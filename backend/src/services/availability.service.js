
const { Op } = require("sequelize");
const { DateTime } = require("luxon");

const Provider = require("../models/provider.model");
const Service = require("../models/service.model");
const ServiceSlotSetting = require(
  "../models/service-slot-setting.model"
);
const GeneratedSlot = require(
  "../models/generated-slot.model"
);
const ProviderResource = require(
  "../models/provider-resource.model"
);
const ServiceResourceAssignment = require(
  "../models/service-resource-assignment.model"
);
const ProviderAvailabilityBlock = require(
  "../models/provider-availability-block.model"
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

const TIMEZONE = "Asia/Kolkata";
const MAX_CANDIDATES = 10000;

// --------------------------------------------
// HELPERS
// --------------------------------------------

const createError = (message, statusCode = 400) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const overlaps = (aStart, aEnd, bStart, bEnd) => {
  return aStart < bEnd && aEnd > bStart;
};

const getISTDateTime = (value) => {
  return DateTime.fromJSDate(
    value instanceof Date ? value : new Date(value),
    { zone: TIMEZONE }
  );
};

const getMinutes = (dateTime) => {
  return dateTime.hour * 60 + dateTime.minute;
};

const idKey = (value) => String(value);

// Calculate the highest simultaneous occupancy
// inside the candidate appointment interval.
const getPeakPooledOccupancy = (
  reservations,
  start,
  end
) => {
  const events = [];

  for (const reservation of reservations) {
    if (
      !overlaps(
        start,
        end,
        reservation.start,
        reservation.end
      )
    ) {
      continue;
    }

    events.push({
      time: Math.max(start, reservation.start),
      change: Number(reservation.quantity),
    });

    events.push({
      time: Math.min(end, reservation.end),
      change: -Number(reservation.quantity),
    });
  }

  // Process ending reservations before
  // starting reservations at the same time.
  events.sort(
    (a, b) =>
      a.time - b.time ||
      a.change - b.change
  );

  let occupied = 0;
  let peak = 0;

  for (const event of events) {
    occupied += event.change;
    peak = Math.max(peak, occupied);
  }

  return peak;
};

const groupResourceAllocations = (
  allocations,
  parentIdField
) => {
  const result = new Map();

  for (const allocation of allocations) {
    const parentId = idKey(
      allocation[parentIdField]
    );

    const resourceId = idKey(
      allocation.resource_id
    );

    if (!result.has(parentId)) {
      result.set(parentId, new Set());
    }

    result.get(parentId).add(resourceId);
  }

  return result;
};

const getApplicableBlocks = (
  blocks,
  slotDate
) => {
  return blocks.filter(
    (block) => block.block_date === slotDate
  );
};

// --------------------------------------------
// MAIN AVAILABILITY SERVICE
// --------------------------------------------

const checkAvailability = async (payload) => {
  const {
    service_id: serviceId,
    start_date: startDate,
    end_date: endDate,
    quantity,
  } = payload;

  const now = DateTime.utc();
  const nowIST = now.setZone(TIMEZONE);

  const requestedStart = DateTime.fromISO(
    startDate,
    { zone: TIMEZONE }
  ).startOf("day");

  const requestedEnd = DateTime.fromISO(
    endDate,
    { zone: TIMEZONE }
  ).startOf("day");

  const service = await Service.findByPk(serviceId);

  if (!service || !service.is_active) {
    throw createError(
      "Service not found or unavailable",
      404
    );
  }

  const provider = await Provider.findByPk(
    service.provider_id
  );

  if (
    !provider ||
    provider.status !== "approved"
  ) {
    throw createError(
      "Provider is unavailable",
      404
    );
  }

  const settings =
    await ServiceSlotSetting.findOne({
      where: {
        service_id: service.id,
      },
    });

  if (
    !settings ||
    !settings.is_booking_enabled
  ) {
    throw createError(
      "Booking is not enabled for this service",
      409
    );
  }

  const bookingWindowDays = Number(
    settings.booking_window_days
  );

  const todayIST = nowIST.startOf("day");

  const lastAllowedDate = todayIST.plus({
    days: bookingWindowDays - 1,
  });

  if (
    requestedStart < todayIST ||
    requestedEnd > lastAllowedDate
  ) {
    throw createError(
      `Requested dates must be within the next ${bookingWindowDays} calendar days, including today`,
      400
    );
  }

  const capacityType = settings.capacity_type;

  if (
    !["resource", "pooled"].includes(
      capacityType
    )
  ) {
    throw createError(
      "Invalid service capacity configuration",
      409
    );
  }

  // ------------------------------------------
  // REQUESTED UTC DATE RANGE
  // ------------------------------------------

  const rangeStartUTC = requestedStart
    .toUTC()
    .toJSDate();

  const rangeEndUTC = requestedEnd
    .plus({ days: 1 })
    .toUTC()
    .toJSDate();

  // ------------------------------------------
  // GENERATED CANDIDATE SLOTS
  // ------------------------------------------

  const generatedSlots =
    await GeneratedSlot.findAll({
      where: {
        service_id: service.id,
        slot_date: {
          [Op.between]: [
            startDate,
            endDate,
          ],
        },
      },

      order: [
        ["start_at", "ASC"],
        ["id", "ASC"],
      ],

      limit: MAX_CANDIDATES + 1,
    });

  if (
    generatedSlots.length > MAX_CANDIDATES
  ) {
    throw createError(
      "Too many appointment candidates requested",
      400
    );
  }

  // ------------------------------------------
  // PROVIDER AVAILABILITY BLOCKS
  // ------------------------------------------

  const blocks =
    await ProviderAvailabilityBlock.findAll({
      where: {
        provider_id: provider.id,
        block_date: {
          [Op.between]: [
            startDate,
            endDate,
          ],
        },
      },
    });

  // ------------------------------------------
  // ELIGIBLE ACTIVE RESOURCES
  // ------------------------------------------

  let resourceIds = [];

  if (capacityType === "resource") {
    const assignments =
      await ServiceResourceAssignment.findAll({
        where: {
          service_id: service.id,
        },
        attributes: ["resource_id"],
      });

    const assignedIds = assignments.map(
      (item) => item.resource_id
    );

    if (assignedIds.length > 0) {
      const resources =
        await ProviderResource.findAll({
          where: {
            id: {
              [Op.in]: assignedIds,
            },
            provider_id: provider.id,
            is_active: true,
          },
          attributes: ["id"],
        });

      resourceIds = [
        ...new Set(
          resources.map(
            (resource) =>
              idKey(resource.id)
          )
        ),
      ];
    }
  }

  // ------------------------------------------
  // CAPACITY-CONSUMING BOOKINGS
  // ------------------------------------------

  // Confirmed bookings always consume capacity.
  //
  // Pending-payment bookings consume capacity
  // ONLY before their payment deadline.
  //
  // Expired and cancelled bookings do not
  // consume capacity.

  const bookings = await Booking.findAll({
    where: {
      provider_id: provider.id,

      [Op.or]: [
        {
          status: "confirmed",
        },
        {
          status: "pending_payment",
          payment_expires_at: {
            [Op.gt]: now.toJSDate(),
          },
        },
      ],

      slot_start_at: {
        [Op.lt]: rangeEndUTC,
      },

      slot_end_at: {
        [Op.gt]: rangeStartUTC,
      },
    },
  });

  // ------------------------------------------
  // ACTIVE TEMPORARY HOLDS
  // ------------------------------------------

  const holds = await SlotHold.findAll({
    where: {
      provider_id: provider.id,
      status: "active",

      expires_at: {
        [Op.gt]: now.toJSDate(),
      },

      slot_start_at: {
        [Op.lt]: rangeEndUTC,
      },

      slot_end_at: {
        [Op.gt]: rangeStartUTC,
      },
    },
  });

  const bookingIds = bookings.map(
    (booking) => booking.id
  );

  const holdIds = holds.map(
    (hold) => hold.id
  );

  // ------------------------------------------
  // RESOURCE ALLOCATIONS
  // ------------------------------------------

  const bookingResources =
    bookingIds.length > 0
      ? await BookingResource.findAll({
          where: {
            booking_id: {
              [Op.in]: bookingIds,
            },
          },
        })
      : [];

  const holdResources =
    holdIds.length > 0
      ? await SlotHoldResource.findAll({
          where: {
            hold_id: {
              [Op.in]: holdIds,
            },
          },
        })
      : [];

  const bookingAllocationMap =
    groupResourceAllocations(
      bookingResources,
      "booking_id"
    );

  const holdAllocationMap =
    groupResourceAllocations(
      holdResources,
      "hold_id"
    );

  // ------------------------------------------
  // RESOURCE RESERVATIONS
  // ------------------------------------------

  const resourceReservations = [];

  for (const booking of bookings) {
    if (
      booking.capacity_type !== "resource"
    ) {
      continue;
    }

    const allocations =
      bookingAllocationMap.get(
        idKey(booking.id)
      );

    resourceReservations.push({
      start: new Date(
        booking.slot_start_at
      ).getTime(),

      end: new Date(
        booking.slot_end_at
      ).getTime(),

      resourceIds:
        allocations ?? new Set(),

      // If allocation data is incomplete,
      // conservatively block resources.
      unallocated:
        !allocations ||
        allocations.size === 0,
    });
  }

  for (const hold of holds) {
    if (
      hold.capacity_type !== "resource"
    ) {
      continue;
    }

    const allocations =
      holdAllocationMap.get(
        idKey(hold.id)
      );

    resourceReservations.push({
      start: new Date(
        hold.slot_start_at
      ).getTime(),

      end: new Date(
        hold.slot_end_at
      ).getTime(),

      resourceIds:
        allocations ?? new Set(),

      unallocated:
        !allocations ||
        allocations.size === 0,
    });
  }

  // ------------------------------------------
  // POOLED RESERVATIONS
  // ------------------------------------------

  const pooledReservations = [];

  for (const booking of bookings) {
    if (
      booking.capacity_type === "pooled" &&
      idKey(booking.service_id) ===
        idKey(service.id)
    ) {
      pooledReservations.push({
        start: new Date(
          booking.slot_start_at
        ).getTime(),

        end: new Date(
          booking.slot_end_at
        ).getTime(),

        quantity: Number(
          booking.quantity
        ),
      });
    }
  }

  for (const hold of holds) {
    if (
      hold.capacity_type === "pooled" &&
      idKey(hold.service_id) ===
        idKey(service.id)
    ) {
      pooledReservations.push({
        start: new Date(
          hold.slot_start_at
        ).getTime(),

        end: new Date(
          hold.slot_end_at
        ).getTime(),

        quantity: Number(
          hold.quantity
        ),
      });
    }
  }

  // ------------------------------------------
  // MINIMUM ADVANCE BOOKING TIME
  // ------------------------------------------

  const minAdvanceMinutes = Number(
    settings.min_advance_minutes
  );

  const earliestStart = now
    .plus({
      minutes: minAdvanceMinutes,
    })
    .toMillis();

  // ------------------------------------------
  // GROUP SLOTS BY DATE
  // ------------------------------------------

  const dateMap = new Map();

  for (
    let date = requestedStart;
    date <= requestedEnd;
    date = date.plus({ days: 1 })
  ) {
    dateMap.set(
      date.toISODate(),
      []
    );
  }

  // ------------------------------------------
  // EVALUATE CANDIDATE SLOTS
  // ------------------------------------------

  for (const candidate of generatedSlots) {
    const startIST = getISTDateTime(
      candidate.start_at
    );

    const endIST = getISTDateTime(
      candidate.end_at
    );

    if (
      !startIST.isValid ||
      !endIST.isValid
    ) {
      throw createError(
        "Invalid generated slot timestamp",
        500
      );
    }

    const slotDate =
      startIST.toISODate();

    const startMs =
      startIST.toMillis();

    const endMs =
      endIST.toMillis();

    // Reject malformed or stale candidate
    // slots with invalid duration.

    if (
      slotDate !==
        candidate.slot_date ||
      endMs <= startMs ||
      endMs - startMs !==
        Number(
          service.duration_minutes
        ) * 60000
    ) {
      continue;
    }

    if (!dateMap.has(slotDate)) {
      continue;
    }

    const dateBlocks =
      getApplicableBlocks(
        blocks,
        slotDate
      );

    const startMinute =
      getMinutes(startIST);

    const endMinute =
      getMinutes(endIST);

    // General business/service closures.

    const generalBlocked =
      isSlotBlocked({
        blocks: dateBlocks,
        serviceId: service.id,
        resourceIds: [],
        slotDate,
        startMinute,
        endMinute,
        capacityType: "pooled",
      });

    let availableCapacity = 0;

    if (!generalBlocked) {
      if (
        capacityType === "pooled"
      ) {
        // ----------------------------------
        // POOLED CAPACITY
        // ----------------------------------

        const defaultCapacity =
          Number(
            settings.default_capacity
          );

        const reservedCapacity =
          getPeakPooledOccupancy(
            pooledReservations,
            startMs,
            endMs
          );

        availableCapacity =
          Math.max(
            0,
            defaultCapacity -
              reservedCapacity
          );
      } else {
        // ----------------------------------
        // RESOURCE CAPACITY
        // ----------------------------------

        // Each eligible resource must be:
        // active, assigned, unblocked,
        // and not already reserved.

        for (
          const resourceId of resourceIds
        ) {
          const blockedByResource =
            isSlotBlocked({
              blocks: dateBlocks,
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

          if (
            blockedByResource
          ) {
            continue;
          }

          const occupied =
            resourceReservations.some(
              (reservation) => {
                if (
                  !overlaps(
                    startMs,
                    endMs,
                    reservation.start,
                    reservation.end
                  )
                ) {
                  return false;
                }

                return (
                  reservation.unallocated ||
                  reservation.resourceIds.has(
                    resourceId
                  )
                );
              }
            );

          if (!occupied) {
            availableCapacity += 1;
          }
        }
      }
    }

    // --------------------------------------
    // MINIMUM ADVANCE CHECK
    // --------------------------------------

    const withinAdvanceTime =
      startMs >= earliestStart;

    const isAvailable =
      withinAdvanceTime &&
      availableCapacity >= quantity;

    // --------------------------------------
    // RESPONSE SLOT
    // --------------------------------------

    dateMap.get(slotDate).push({
      start_at: startIST.toISO(),
      end_at: endIST.toISO(),

      start_time:
        startIST.toFormat("HH:mm"),

      end_time:
        endIST.toFormat("HH:mm"),

      available_capacity:
        withinAdvanceTime
          ? availableCapacity
          : 0,

      is_available:
        isAvailable,
    });
  }

  // ------------------------------------------
  // BUILD DATE RESPONSE
  // ------------------------------------------

  const dates = [];

  for (
    const [date, slots] of dateMap
  ) {
    dates.push({
      date,

      total_slots:
        slots.length,

      available_slots:
        slots.filter(
          (slot) =>
            slot.is_available
        ).length,

      slots,
    });
  }

  // ------------------------------------------
  // FINAL RESPONSE
  // ------------------------------------------

  return {
    service_id:
      idKey(service.id),

    provider_id:
      idKey(provider.id),

    service_name:
      service.name,

    duration_minutes:
      Number(
        service.duration_minutes
      ),

    capacity_type:
      capacityType,

    timezone:
      TIMEZONE,

    booking_window_days:
      bookingWindowDays,

    min_advance_minutes:
      minAdvanceMinutes,

    quantity,
    dates,
  };
};

module.exports = {
  checkAvailability,
};
