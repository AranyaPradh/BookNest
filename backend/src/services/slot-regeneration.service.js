
const Service = require("../models/service.model");

const ServiceResourceAssignment = require(
  "../models/service-resource-assignment.model"
);

const {
  addSlotGenerationJob,
} = require("../queues/slot.queue");

// Enqueue regeneration for a list of services.
const regenerateServices = async (
  serviceIds,
  reason = "provider-config-updated"
) => {
  const ids = [
    ...new Set(
      serviceIds
        .filter((id) => id != null)
        .map((id) => String(id))
    ),
  ];

  const results = await Promise.allSettled(
    ids.map((serviceId) =>
      addSlotGenerationJob(serviceId, reason)
    )
  );

  const failedServices = [];

  results.forEach((result, index) => {
    if (result.status === "rejected") {
      failedServices.push(ids[index]);

      console.error(
        `[Slot Regeneration] Failed for service ${ids[index]}:`,
        result.reason
      );
    }
  });

  console.log(
    `[Slot Regeneration] ${ids.length - failedServices.length}/${ids.length} jobs queued. Reason: ${reason}`
  );

  return {
    total: ids.length,
    queued: ids.length - failedServices.length,
    failed: failedServices.length,
    failed_service_ids: failedServices,
  };
};

// Regenerate one service.
const regenerateService = async (
  serviceId,
  reason
) => {
  return regenerateServices([serviceId], reason);
};

// Regenerate all services owned by a provider.
const regenerateProviderServices = async (
  providerId,
  reason
) => {
  const services = await Service.findAll({
    where: {
      provider_id: providerId,
    },
    attributes: ["id"],
  });

  return regenerateServices(
    services.map((service) => service.id),
    reason
  );
};

// Regenerate services assigned to a resource.
const regenerateResourceServices = async (
  providerId,
  resourceId,
  reason
) => {
  const assignments =
    await ServiceResourceAssignment.findAll({
      where: {
        resource_id: resourceId,
      },
      attributes: ["service_id"],
    });

  const assignedIds = assignments.map(
    (assignment) => assignment.service_id
  );

  if (assignedIds.length === 0) {
    return regenerateServices([], reason);
  }

  // Verify that all target services belong
  // to the authenticated provider.
  const services = await Service.findAll({
    where: {
      id: assignedIds,
      provider_id: providerId,
    },
    attributes: ["id"],
  });

  return regenerateServices(
    services.map((service) => service.id),
    reason
  );
};

module.exports = {
  regenerateServices,
  regenerateService,
  regenerateProviderServices,
  regenerateResourceServices,
};
