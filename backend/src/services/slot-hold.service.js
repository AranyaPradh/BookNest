
const crypto = require("node:crypto");
const { Op, Transaction } = require("sequelize");
const { DateTime } = require("luxon");

const sequelize = require("../config/db");

const Provider = require("../models/provider.model");
const Service = require("../models/service.model");

const GeneratedSlot = require(
  "../models/generated-slot.model"
);

const ServiceSlotSetting = require(
  "../models/service-slot-setting.model"
);

const ProviderWorkingHour = require(
  "../models/provider-working-hour.model"
);

const ProviderAvailabilityBlock = require(
  "../models/provider-availability-block.model"
);

const ProviderResource = require(
  "../models/provider-resource.model"
);

const ServiceResourceAssignment = require(
  "../models/service-resource-assignment.model"
);

const Booking = require("../models/booking.model");

const BookingResource = require(
  "../models/booking-resource.model"
);

const SlotHold = require("../models/slot-hold.model");

const SlotHoldResource = require(
  "../models/slot-hold-resource.model"
);

const {
  isSlotBlocked,
} = require("./availability-block-check.service");

const {
  scheduleHoldExpiration,
} = require("../queues/hold.queue");

// --------------------------------------------------
// CONFIGURATION
// --------------------------------------------------

const TIMEZONE = "Asia/Kolkata";
const HOLD_MINUTES = 5;
const MAX_ACTIVE_HOLDS_PER_PROVIDER = 3;

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

const createError = (message, statusCode = 400) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const overlaps = (aStart, aEnd, bStart, bEnd) => {
  return aStart < bEnd && aEnd > bStart;
};

const toMillis = (value) => {
  return new Date(value).getTime();
};

const timeToSeconds = (value) => {
  const [hours, minutes, seconds = 0] =
    String(value).split(":").map(Number);

  return (
    hours * 3600 +
    minutes * 60 +
    seconds
  );
};

// --------------------------------------------------
// PROVIDER LOCK
// --------------------------------------------------

// All capacity-changing operations must acquire
// the provider lock first.
//
// requireApproved=false lets expiry/release
// cleanup continue even if the provider
// has subsequently been rejected or disabled.

const lockProvider = async (
  providerId,
  transaction,
  { requireApproved = true } = {}
) => {
  const provider = await Provider.findByPk(
    providerId,
    {
      transaction,
      lock: transaction.LOCK.UPDATE,
    }
  );

  if (!provider) {
    throw createError(
      "Provider not found",
      404
    );
  }

  if (
    requireApproved &&
    provider.status !== "approved"
  ) {
    throw createError(
      "Provider unavailable",
      409
    );
  }

  return provider;
};

// --------------------------------------------------
// HOLD SERIALIZATION
// --------------------------------------------------

const getEffectiveHoldStatus = (
  hold,
  nowMs
) => {
  if (
    hold.status === "active" &&
    toMillis(hold.expires_at) <= nowMs
  ) {
    return "expired";
  }

  return hold.status;
};

const serializeHold = (
  hold,
  resourceIds = []
) => {
  const plain = hold.get({
    plain: true,
  });

  // Never expose the internal hold token.
  delete plain.hold_token;

  return {
    ...plain,

    effective_status:
      getEffectiveHoldStatus(
        hold,
        Date.now()
      ),

    resource_ids:
      resourceIds.map(String),
  };
};

// --------------------------------------------------
// GET ELIGIBLE SERVICE RESOURCES
// --------------------------------------------------

const getResourceIds = async (
  serviceId,
  providerId,
  transaction
) => {
  const assignments =
    await ServiceResourceAssignment.findAll({
      where: {
        service_id: serviceId,
      },

      attributes: ["resource_id"],

      transaction,
    });

  if (!assignments.length) {
    return [];
  }

  const resources =
    await ProviderResource.findAll({
      where: {
        id: {
          [Op.in]: assignments.map(
            (item) => item.resource_id
          ),
        },

        provider_id: providerId,
        is_active: true,
      },

      attributes: ["id"],

      order: [["id", "ASC"]],

      transaction,
    });

  return resources.map(
    (resource) => String(resource.id)
  );
};

// --------------------------------------------------
// READ CAPACITY-CONSUMING RESERVATIONS
// --------------------------------------------------

const readReservedIntervals = async ({
  providerId,
  startAt,
  endAt,
  now,
  transaction,
}) => {
  const overlapping = {
    slot_start_at: {
      [Op.lt]: endAt,
    },

    slot_end_at: {
      [Op.gt]: startAt,
    },
  };

  // ----------------------------------------------
  // UPDATED BOOKING OCCUPANCY CONDITION
  // ----------------------------------------------
  //
  // Confirmed bookings always reserve capacity.
  //
  // Pending-payment bookings reserve capacity
  // only while their payment deadline is valid.
  //
  // Overdue pending-payment bookings, expired
  // bookings and cancelled bookings do not
  // block a new slot hold.

  const bookings = await Booking.findAll({
    where: {
      provider_id: providerId,

      [Op.or]: [
        {
          status: "confirmed",
        },
        {
          status: "pending_payment",

          payment_expires_at: {
            [Op.gt]: now,
          },
        },
      ],

      ...overlapping,
    },

    transaction,
  });

  // ----------------------------------------------
  // ACTIVE, UNEXPIRED HOLDS
  // ----------------------------------------------

  const holds = await SlotHold.findAll({
    where: {
      provider_id: providerId,

      status: "active",

      expires_at: {
        [Op.gt]: now,
      },

      ...overlapping,
    },

    transaction,
  });

  // ----------------------------------------------
  // RESOURCE ALLOCATION RECORDS
  // ----------------------------------------------

  const bookingResources = bookings.length
    ? await BookingResource.findAll({
        where: {
          booking_id: {
            [Op.in]: bookings.map(
              (booking) => booking.id
            ),
          },
        },

        transaction,
      })
    : [];

  const holdResources = holds.length
    ? await SlotHoldResource.findAll({
        where: {
          hold_id: {
            [Op.in]: holds.map(
              (hold) => hold.id
            ),
          },
        },

        transaction,
      })
    : [];

  const bookingMap = new Map();
  const holdMap = new Map();

  // Group booking resources by booking ID.

  for (const item of bookingResources) {
    const key = String(item.booking_id);

    if (!bookingMap.has(key)) {
      bookingMap.set(key, new Set());
    }

    bookingMap.get(key).add(
      String(item.resource_id)
    );
  }

  // Group hold resources by hold ID.

  for (const item of holdResources) {
    const key = String(item.hold_id);

    if (!holdMap.has(key)) {
      holdMap.set(key, new Set());
    }

    holdMap.get(key).add(
      String(item.resource_id)
    );
  }

  const resourceReservations = [];
  const pooledReservations = [];

  // ----------------------------------------------
  // NORMALIZE RESERVATIONS
  // ----------------------------------------------

  const appendReservation = (
    record,
    allocations
  ) => {
    const reservation = {
      start: toMillis(
        record.slot_start_at
      ),

      end: toMillis(
        record.slot_end_at
      ),

      serviceId: String(
        record.service_id
      ),

      quantity: Number(
        record.quantity
      ),
    };

    if (
      record.capacity_type === "resource"
    ) {
      const ids = allocations.get(
        String(record.id)
      );

      resourceReservations.push({
        ...reservation,

        resourceIds:
          ids || new Set(),

        // Missing allocations are handled
        // conservatively to avoid double-booking.
        unallocated:
          !ids || ids.size === 0,
      });
    } else if (
      record.capacity_type === "pooled"
    ) {
      pooledReservations.push(
        reservation
      );
    }
  };

  bookings.forEach((record) => {
    appendReservation(
      record,
      bookingMap
    );
  });

  holds.forEach((record) => {
    appendReservation(
      record,
      holdMap
    );
  });

  return {
    resourceReservations,
    pooledReservations,
  };
};

// --------------------------------------------------
// PEAK POOLED OCCUPANCY
// --------------------------------------------------

const peakPooledOccupancy = (
  reservations,
  serviceId,
  startMs,
  endMs
) => {
  const events = [];

  for (const item of reservations) {
    if (
      item.serviceId !==
        String(serviceId) ||
      !overlaps(
        startMs,
        endMs,
        item.start,
        item.end
      )
    ) {
      continue;
    }

    events.push({
      time: Math.max(
        startMs,
        item.start
      ),

      delta: item.quantity,
    });

    events.push({
      time: Math.min(
        endMs,
        item.end
      ),

      delta: -item.quantity,
    });
  }

  // For half-open intervals, process an ending
  // reservation before a starting reservation
  // when they share the same timestamp.

  events.sort(
    (a, b) =>
      a.time - b.time ||
      a.delta - b.delta
  );

  let occupied = 0;
  let peak = 0;

  for (const event of events) {
    occupied += event.delta;

    peak = Math.max(
      peak,
      occupied
    );
  }

  return peak;
};

// --------------------------------------------------
// CREATE TEMPORARY SLOT HOLD
// --------------------------------------------------

const createHold = async (
  customerId,
  payload
) => {
  const requestedStart = DateTime.fromISO(
    payload.start_at,
    { setZone: true }
  ).toUTC();

  const result = await sequelize.transaction(
    {
      isolationLevel:
        Transaction.ISOLATION_LEVELS.READ_COMMITTED,
    },

    async (transaction) => {
      // ------------------------------------------
      // LOAD SERVICE
      // ------------------------------------------

      const service = await Service.findByPk(
        payload.service_id,
        { transaction }
      );

      if (
        !service ||
        !service.is_active
      ) {
        throw createError(
          "Service unavailable",
          404
        );
      }

      // ------------------------------------------
      // LOCK PROVIDER
      // ------------------------------------------

      const provider = await lockProvider(
        service.provider_id,
        transaction
      );

      await service.reload({
        transaction,
      });

      if (
        !service.is_active ||
        String(service.provider_id) !==
          String(provider.id)
      ) {
        throw createError(
          "Service unavailable",
          409
        );
      }

      // ------------------------------------------
      // SERVICE SLOT CONFIGURATION
      // ------------------------------------------

      const settings =
        await ServiceSlotSetting.findOne({
          where: {
            service_id: service.id,
          },

          transaction,
        });

      if (
        !settings ||
        !settings.is_booking_enabled
      ) {
        throw createError(
          "Bookings are disabled",
          409
        );
      }

      const duration = Number(
        service.duration_minutes
      );

      const minAdvance = Number(
        settings.min_advance_minutes
      );

      const windowDays = Number(
        settings.booking_window_days
      );

      const capacityType =
        settings.capacity_type;

      if (
        !Number.isInteger(duration) ||
        duration <= 0 ||
        !Number.isInteger(minAdvance) ||
        minAdvance < 0 ||
        ![7, 15, 30].includes(
          windowDays
        ) ||
        !["resource", "pooled"].includes(
          capacityType
        )
      ) {
        throw createError(
          "Invalid service booking configuration",
          409
        );
      }

      // ------------------------------------------
      // APPOINTMENT DATE CALCULATION
      // ------------------------------------------

      const now = DateTime.utc();

      const end = requestedStart.plus({
        minutes: duration,
      });

      const localStart =
        requestedStart.setZone(TIMEZONE);

      const localEnd =
        end.setZone(TIMEZONE);

      const today = now
        .setZone(TIMEZONE)
        .startOf("day");

      const lastDate = today.plus({
        days: windowDays - 1,
      });

      // ------------------------------------------
      // BOOKING WINDOW CHECK
      // ------------------------------------------

      if (
        localStart.startOf("day") <
          today ||
        localStart.startOf("day") >
          lastDate
      ) {
        throw createError(
          "Appointment is outside the booking window",
          409
        );
      }

      // ------------------------------------------
      // MINIMUM ADVANCE TIME
      // ------------------------------------------

      if (
        requestedStart.toMillis() <
        now
          .plus({
            minutes: minAdvance,
          })
          .toMillis()
      ) {
        throw createError(
          "Minimum advance booking time not met",
          409
        );
      }

      // ------------------------------------------
      // PREVENT OVERNIGHT APPOINTMENTS
      // ------------------------------------------

      if (
        localStart.toISODate() !==
        localEnd
          .minus({
            milliseconds: 1,
          })
          .toISODate()
      ) {
        throw createError(
          "Overnight appointments are not supported",
          409
        );
      }

      const slotDate =
        localStart.toISODate();

      // ------------------------------------------
      // CHECK GENERATED SLOT
      // ------------------------------------------

      const candidate =
        await GeneratedSlot.findOne({
          where: {
            service_id: service.id,
            slot_date: slotDate,

            start_at:
              requestedStart.toJSDate(),
          },

          transaction,
        });

      if (
        !candidate ||
        toMillis(candidate.end_at) !==
          end.toMillis()
      ) {
        throw createError(
          "Selected appointment time is unavailable",
          409
        );
      }

      // ------------------------------------------
      // REVALIDATE WORKING HOURS
      // ------------------------------------------

      const dayOfWeek =
        localStart.weekday % 7;

      const workingHours =
        await ProviderWorkingHour.findAll({
          where: {
            provider_id: provider.id,
            day_of_week: dayOfWeek,
            is_active: true,
          },

          transaction,
        });

      const startSeconds =
        localStart.hour * 3600 +
        localStart.minute * 60;

      const endSeconds =
        localEnd.hour * 3600 +
        localEnd.minute * 60;

      const insideWorkingHours =
        workingHours.some(
          (interval) =>
            startSeconds >=
              timeToSeconds(
                interval.start_time
              ) &&
            endSeconds <=
              timeToSeconds(
                interval.end_time
              )
        );

      if (!insideWorkingHours) {
        throw createError(
          "Appointment is outside working hours",
          409
        );
      }

      // ------------------------------------------
      // PROVIDER AVAILABILITY BLOCKS
      // ------------------------------------------

      const blocks =
        await ProviderAvailabilityBlock.findAll({
          where: {
            provider_id: provider.id,
            block_date: slotDate,
          },

          transaction,
        });

      // ------------------------------------------
      // LOAD AVAILABLE RESOURCE IDS
      // ------------------------------------------

      const resourceIds =
        capacityType === "resource"
          ? await getResourceIds(
              service.id,
              provider.id,
              transaction
            )
          : [];

      // ------------------------------------------
      // GENERAL BUSINESS/SERVICE BLOCK
      // ------------------------------------------

      const startMinute =
        Math.floor(
          startSeconds / 60
        );

      const endMinute =
        Math.floor(
          endSeconds / 60
        );

      const generalBlocked =
        isSlotBlocked({
          blocks,
          serviceId: service.id,
          resourceIds: [],
          slotDate,
          startMinute,
          endMinute,
          capacityType: "pooled",
        });

      if (generalBlocked) {
        throw createError(
          "Appointment is blocked by provider",
          409
        );
      }

      // ------------------------------------------
      // DUPLICATE HOLD CHECK
      // ------------------------------------------

      const existingHold =
        await SlotHold.findOne({
          where: {
            customer_id: customerId,
            service_id: service.id,

            slot_start_at:
              requestedStart.toJSDate(),

            status: "active",

            expires_at: {
              [Op.gt]:
                now.toJSDate(),
            },
          },

          transaction,
        });

      if (existingHold) {
        const allocations =
          await SlotHoldResource.findAll({
            where: {
              hold_id: existingHold.id,
            },

            transaction,
          });

        return {
          hold: existingHold,

          resourceIds:
            allocations.map(
              (allocation) =>
                allocation.resource_id
            ),

          reused: true,
        };
      }

      // ------------------------------------------
      // READ PROVIDER-WIDE RESERVATIONS
      // ------------------------------------------

      // This includes:
      // 1. Confirmed bookings
      // 2. Pending-payment bookings with
      //    valid payment deadlines
      // 3. Active, unexpired temporary holds

      const reservations =
        await readReservedIntervals({
          providerId: provider.id,

          startAt:
            requestedStart.toJSDate(),

          endAt:
            end.toJSDate(),

          now:
            now.toJSDate(),

          transaction,
        });

      // ------------------------------------------
      // CAPACITY ALLOCATION
      // ------------------------------------------

      let allocatedResourceIds = [];

      if (
        capacityType === "resource"
      ) {
        for (
          const resourceId of resourceIds
        ) {
          // Check resource-specific closure.

          const resourceBlocked =
            isSlotBlocked({
              blocks,
              serviceId: service.id,

              resourceIds: [
                resourceId,
              ],

              slotDate,
              startMinute,
              endMinute,

              capacityType:
                "resource",
            });

          if (resourceBlocked) {
            continue;
          }

          // Check overlapping reservations.

          const occupied =
            reservations.resourceReservations.some(
              (item) =>
                overlaps(
                  requestedStart.toMillis(),
                  end.toMillis(),
                  item.start,
                  item.end
                ) &&
                (
                  item.unallocated ||
                  item.resourceIds.has(
                    resourceId
                  )
                )
            );

          if (!occupied) {
            allocatedResourceIds = [
              resourceId,
            ];

            break;
          }
        }

        if (
          !allocatedResourceIds.length
        ) {
          throw createError(
            "No resource available for this appointment",
            409
          );
        }
      } else {
        // ----------------------------------------
        // POOLED CAPACITY
        // ----------------------------------------

        const capacity = Number(
          settings.default_capacity
        );

        if (
          !Number.isInteger(capacity) ||
          capacity < 1
        ) {
          throw createError(
            "Invalid pooled capacity",
            409
          );
        }

        const occupied =
          peakPooledOccupancy(
            reservations.pooledReservations,
            service.id,
            requestedStart.toMillis(),
            end.toMillis()
          );

        if (
          occupied +
            Number(payload.quantity) >
          capacity
        ) {
          throw createError(
            "No pooled capacity available",
            409
          );
        }
      }

      // ------------------------------------------
      // ACTIVE HOLD LIMIT
      // ------------------------------------------

      const activeCount =
        await SlotHold.count({
          where: {
            customer_id: customerId,
            provider_id: provider.id,

            status: "active",

            expires_at: {
              [Op.gt]:
                now.toJSDate(),
            },
          },

          transaction,
        });

      if (
        activeCount >=
        MAX_ACTIVE_HOLDS_PER_PROVIDER
      ) {
        throw createError(
          "Too many active holds. Release an existing hold first",
          429
        );
      }

      // ------------------------------------------
      // CREATE FIVE-MINUTE HOLD
      // ------------------------------------------

      const expiresAt = now
        .plus({
          minutes: HOLD_MINUTES,
        })
        .toJSDate();

      const hold = await SlotHold.create(
        {
          hold_token:
            crypto
              .randomBytes(32)
              .toString("hex"),

          customer_id:
            customerId,

          provider_id:
            provider.id,

          service_id:
            service.id,

          slot_start_at:
            requestedStart.toJSDate(),

          slot_end_at:
            end.toJSDate(),

          quantity:
            Number(payload.quantity),

          capacity_type:
            capacityType,

          status: "active",

          expires_at:
            expiresAt,
        },

        { transaction }
      );

      // ------------------------------------------
      // STORE ALLOCATED RESOURCES
      // ------------------------------------------

      if (
        allocatedResourceIds.length
      ) {
        await SlotHoldResource.bulkCreate(
          allocatedResourceIds.map(
            (resourceId) => ({
              hold_id:
                hold.id,

              resource_id:
                resourceId,
            })
          ),

          { transaction }
        );
      }

      return {
        hold,

        resourceIds:
          allocatedResourceIds,

        reused: false,
      };
    }
  );

  // --------------------------------------------
  // SCHEDULE EXPIRATION AFTER TRANSACTION COMMIT
  // --------------------------------------------

  if (!result.reused) {
    try {
      await scheduleHoldExpiration(
        result.hold.id,
        result.hold.expires_at
      );

      console.log(
        `[Slot Hold] Expiration scheduled for hold ${result.hold.id}`
      );
    } catch (error) {
      // MySQL still enforces expires_at during
      // availability and capacity checks.
      //
      // A recovery sweeper should later persist
      // expired statuses if Redis loses this job.

      console.error(
        "[Slot Hold] Failed to schedule expiration:",
        error
      );
    }
  }

  return {
    ...serializeHold(
      result.hold,
      result.resourceIds
    ),

    reused:
      result.reused,
  };
};

// --------------------------------------------------
// GET CUSTOMER HOLD
// --------------------------------------------------

const getHold = async (
  customerId,
  holdId
) => {
  const hold = await SlotHold.findOne({
    where: {
      id: holdId,
      customer_id: customerId,
    },
  });

  if (!hold) {
    throw createError(
      "Hold not found",
      404
    );
  }

  const allocations =
    await SlotHoldResource.findAll({
      where: {
        hold_id: hold.id,
      },

      attributes: [
        "resource_id",
      ],
    });

  return serializeHold(
    hold,
    allocations.map(
      (allocation) =>
        allocation.resource_id
    )
  );
};

// --------------------------------------------------
// RELEASE CUSTOMER HOLD
// --------------------------------------------------

const releaseHold = async (
  customerId,
  holdId
) => {
  const hold = await sequelize.transaction(
    {
      isolationLevel:
        Transaction.ISOLATION_LEVELS.READ_COMMITTED,
    },

    async (transaction) => {
      // First read identifies provider.

      const found =
        await SlotHold.findOne({
          where: {
            id: holdId,
            customer_id: customerId,
          },

          transaction,
        });

      if (!found) {
        throw createError(
          "Hold not found",
          404
        );
      }

      // Lock provider first to preserve
      // consistent transaction lock order.
      //
      // Cleanup must work even if the provider
      // has since lost approved status.

      await lockProvider(
        found.provider_id,
        transaction,
        { requireApproved: false }
      );

      const current =
        await SlotHold.findOne({
          where: {
            id: holdId,
            customer_id: customerId,
          },

          transaction,

          lock:
            transaction.LOCK.UPDATE,
        });

      if (!current) {
        throw createError(
          "Hold not found",
          404
        );
      }

      if (
        current.status === "consumed"
      ) {
        throw createError(
          "Consumed holds cannot be released",
          409
        );
      }

      if (
        current.status === "active"
      ) {
        const nextStatus =
          toMillis(
            current.expires_at
          ) <= Date.now()
            ? "expired"
            : "released";

        await current.update(
          {
            status:
              nextStatus,
          },

          { transaction }
        );
      }

      return current;
    }
  );

  return serializeHold(hold);
};

// --------------------------------------------------
// EXPIRE HOLD (BULLMQ WORKER)
// --------------------------------------------------

const expireHold = async (
  holdId
) => {
  return sequelize.transaction(
    {
      isolationLevel:
        Transaction.ISOLATION_LEVELS.READ_COMMITTED,
    },

    async (transaction) => {
      const found =
        await SlotHold.findByPk(
          holdId,
          { transaction }
        );

      if (!found) {
        return {
          status: "not_found",
        };
      }

      // Expiration must not depend on
      // the provider still being approved.

      await lockProvider(
        found.provider_id,
        transaction,
        { requireApproved: false }
      );

      const hold =
        await SlotHold.findByPk(
          holdId,
          {
            transaction,

            lock:
              transaction.LOCK.UPDATE,
          }
        );

      if (
        !hold ||
        hold.status !== "active"
      ) {
        return {
          status:
            "already_processed",
        };
      }

      // Do not expire a hold that
      // is not due yet.

      if (
        toMillis(
          hold.expires_at
        ) > Date.now()
      ) {
        return {
          status: "not_due",
        };
      }

      await hold.update(
        {
          status: "expired",
        },

        { transaction }
      );

      return {
        status: "expired",

        hold_id:
          String(hold.id),
      };
    }
  );
};

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

module.exports = {
  createHold,
  getHold,
  releaseHold,
  expireHold,
};

