
const {
  serviceIdSchema,
  assignResourcesSchema,
} = require("../validators/service-resource.validator");

const {
  getServiceResources,
  assignServiceResources,
} = require("../services/service-resource.service");

const validate = (schema, input) => {
  return schema.validate(input, {
    abortEarly: false,
    convert: true,
    allowUnknown: false,
  });
};

const sendValidationError = (res, error) => {
  return res.status(400).json({
    success: false,
    message: "Validation failed",
    errors: error.details.map(
      (detail) => detail.message
    ),
  });
};

// GET /api/v1/provider/services/:serviceId/resources
const getMyServiceResources = async (
  req,
  res,
  next
) => {
  try {
    const { error, value } = validate(
      serviceIdSchema,
      req.params
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const data = await getServiceResources(
      req.user.id,
      value.serviceId
    );

    return res.status(200).json({
      success: true,
      message: "Service resources fetched successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

// PUT /api/v1/provider/services/:serviceId/resources
const saveMyServiceResources = async (
  req,
  res,
  next
) => {
  try {
    const idResult = validate(
      serviceIdSchema,
      req.params
    );

    if (idResult.error) {
      return sendValidationError(
        res,
        idResult.error
      );
    }

    const bodyResult = validate(
      assignResourcesSchema,
      req.body ?? {}
    );

    if (bodyResult.error) {
      return sendValidationError(
        res,
        bodyResult.error
      );
    }

    const data = await assignServiceResources(
      req.user.id,
      idResult.value.serviceId,
      bodyResult.value.resource_ids
    );

    return res.status(200).json({
      success: true,
      message: "Service resources assigned successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getMyServiceResources,
  saveMyServiceResources,
};
