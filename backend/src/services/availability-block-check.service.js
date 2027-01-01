
const { Op } = require("sequelize");

const ProviderAvailabilityBlock = require(
  "../models/provider-availability-block.model"
);

const timeToSeconds = (value) => {
  if (value == null) return null;

  const [hours, minutes, seconds = 0] =
    String(value).split(":").map(Number);

  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    !Number.isInteger(seconds) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59 ||
    seconds < 0 ||
    seconds > 59
  ) {
    throw new Error(`Invalid block time: ${value}`);
  }

  return hours * 3600 + minutes * 60 + seconds;
};

// Half-open interval comparison: [start, end)
const overlaps = (
  startA,
  endA,
  startB,
  endB
) => {
  return startA < endB && endA > startB;
};

const loadAvailabilityBlocks = async ({
  providerId,
  firstDate,
  lastDate,
  transaction,
}) => {
  return ProviderAvailabilityBlock.findAll({
    where: {
      provider_id: providerId,
      block_date: {
        [Op.between]: [firstDate, lastDate],
      },
    },
    transaction,
  });
};

const blockOverlapsSlot = (
  block,
  slotDate,
  slotStartMinute,
  slotEndMinute
) => {
  if (block.block_date !== slotDate) {
    return false;
  }

  // A full-day block overlaps every slot on that date.
  if (
    block.start_time == null &&
    block.end_time == null
  ) {
    return true;
  }

  const blockStart = timeToSeconds(block.start_time);
  const blockEnd = timeToSeconds(block.end_time);

  return overlaps(
    slotStartMinute * 60,
    slotEndMinute * 60,
    blockStart,
    blockEnd
  );
};

const isSlotBlocked = ({
  blocks,
  serviceId,
  resourceIds,
  slotDate,
  startMinute,
  endMinute,
  capacityType,
}) => {
  const overlappingBlocks = blocks.filter((block) =>
    blockOverlapsSlot(
      block,
      slotDate,
      startMinute,
      endMinute
    )
  );

  // Entire business or this specific service
  // has been blocked.
  const globallyBlocked = overlappingBlocks.some(
    (block) =>
      (
        block.service_id == null &&
        block.resource_id == null
      ) ||
      (
        block.service_id != null &&
        String(block.service_id) === String(serviceId)
      )
  );

  if (globallyBlocked) {
    return true;
  }

  // Pooled services do not depend on individual
  // resource assignments in this MVP.
  if (capacityType === "pooled") {
    return false;
  }

  if (resourceIds.length === 0) {
    return true;
  }

  const blockedResourceIds = new Set(
    overlappingBlocks
      .filter((block) => block.resource_id != null)
      .map((block) => String(block.resource_id))
  );

  // Only block the candidate if EVERY eligible
  // resource is unavailable.
  return resourceIds.every((resourceId) =>
    blockedResourceIds.has(String(resourceId))
  );
};

module.exports = {
  loadAvailabilityBlocks,
  isSlotBlocked,
};
