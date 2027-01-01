
const {
  serviceCreateSchema,
  serviceUpdateSchema,
  serviceIdSchema,
} = require("../validators/service.validator");

const {
  createService,
  listServices,
  getServiceById,
  updateService,
  deactivateService,
} = require("../services/service.service");

// Joi validation error response
const validationError = (res, error) => {
  return res.status(400).json({
    success: false,
    message: "Validation failed",
    errors: error.details.map((item) => item.message),
  });
};

// POST /provider/services
const addService = async (req, res, next) => {
  try {
    const { error, value } = serviceCreateSchema.validate(
      req.body ?? {},
      { abortEarly: false }
    );

    if (error) {
      return validationError(res, error);
    }

    const data = await createService(req.user.id, value);

    return res.status(201).json({
      success: true,
      message: "Service created successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

// GET /provider/services
const getServices = async (req, res, next) => {
  try {
    const data = await listServices(req.user.id);

    return res.status(200).json({
      success: true,
      message: "Services fetched successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

// GET /provider/services/:id
const getService = async (req, res, next) => {
  try {
    const { error, value } = serviceIdSchema.validate(
      req.params,
      { abortEarly: false }
    );

    if (error) {
      return validationError(res, error);
    }

    const data = await getServiceById(
      req.user.id,
      value.id
    );

    return res.status(200).json({
      success: true,
      message: "Service fetched successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

// PATCH /provider/services/:id
const editService = async (req, res, next) => {
  try {
    const params = serviceIdSchema.validate(
      req.params,
      { abortEarly: false }
    );

    if (params.error) {
      return validationError(res, params.error);
    }

    const body = serviceUpdateSchema.validate(
      req.body ?? {},
      { abortEarly: false }
    );

    if (body.error) {
      return validationError(res, body.error);
    }

    const data = await updateService(
      req.user.id,
      params.value.id,
      body.value
    );

    return res.status(200).json({
      success: true,
      message: "Service updated successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

// DELETE /provider/services/:id
const removeService = async (req, res, next) => {
  try {
    const { error, value } = serviceIdSchema.validate(
      req.params,
      { abortEarly: false }
    );

    if (error) {
      return validationError(res, error);
    }

    const data = await deactivateService(
      req.user.id,
      value.id
    );

    return res.status(200).json({
      success: true,
      message: "Service deactivated successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  addService,
  getServices,
  getService,
  editService,
  removeService,
};
