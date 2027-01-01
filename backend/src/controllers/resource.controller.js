
const {
  createResourceSchema,
  updateResourceSchema,
  resourceIdSchema,
} = require("../validators/resource.validator");

const resourceService = require(
  "../services/resource.service"
);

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
    errors: error.details.map((detail) => detail.message),
  });
};

// POST /api/v1/provider/resources
const createResource = async (req, res, next) => {
  try {
    const { error, value } = validate(
      createResourceSchema,
      req.body ?? {}
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const resource = await resourceService.createResource(
      req.user.id,
      value
    );

    return res.status(201).json({
      success: true,
      message: "Resource created successfully",
      data: resource,
    });
  } catch (error) {
    return next(error);
  }
};

// GET /api/v1/provider/resources
const getResources = async (req, res, next) => {
  try {
    const resources = await resourceService.getResources(
      req.user.id
    );

    return res.status(200).json({
      success: true,
      message: "Resources fetched successfully",
      data: resources,
    });
  } catch (error) {
    return next(error);
  }
};

// GET /api/v1/provider/resources/:id
const getResourceById = async (req, res, next) => {
  try {
    const { error, value } = validate(
      resourceIdSchema,
      req.params
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const resource = await resourceService.getResourceById(
      req.user.id,
      value.id
    );

    return res.status(200).json({
      success: true,
      message: "Resource fetched successfully",
      data: resource,
    });
  } catch (error) {
    return next(error);
  }
};

// PATCH /api/v1/provider/resources/:id
const updateResource = async (req, res, next) => {
  try {
    const idResult = validate(
      resourceIdSchema,
      req.params
    );

    if (idResult.error) {
      return sendValidationError(res, idResult.error);
    }

    const bodyResult = validate(
      updateResourceSchema,
      req.body ?? {}
    );

    if (bodyResult.error) {
      return sendValidationError(res, bodyResult.error);
    }

    const resource = await resourceService.updateResource(
      req.user.id,
      idResult.value.id,
      bodyResult.value
    );

    return res.status(200).json({
      success: true,
      message: "Resource updated successfully",
      data: resource,
    });
  } catch (error) {
    return next(error);
  }
};

// DELETE /api/v1/provider/resources/:id
const deactivateResource = async (req, res, next) => {
  try {
    const { error, value } = validate(
      resourceIdSchema,
      req.params
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const resource =
      await resourceService.deactivateResource(
        req.user.id,
        value.id
      );

    return res.status(200).json({
      success: true,
      message: "Resource deactivated successfully",
      data: resource,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  createResource,
  getResources,
  getResourceById,
  updateResource,
  deactivateResource,
};
