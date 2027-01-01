
const {
  createHoldSchema,
  holdIdSchema,
} = require("../validators/slot-hold.validator");

const holdService = require(
  "../services/slot-hold.service"
);

const validate = (schema, input) =>
  schema.validate(input, {
    abortEarly: false,
    convert: true,
    allowUnknown: false,
  });

const sendValidationError = (res, error) =>
  res.status(400).json({
    success: false,
    message: "Validation failed",
    errors: error.details.map(
      (item) => item.message
    ),
  });

const createHold = async (req, res, next) => {
  try {
    const { error, value } = validate(
      createHoldSchema,
      req.body ?? {}
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const data = await holdService.createHold(
      req.user.id,
      value
    );

    return res
      .status(data.reused ? 200 : 201)
      .json({
        success: true,
        message: data.reused
          ? "Existing active hold returned"
          : "Temporary hold created successfully",
        data,
      });
  } catch (error) {
    return next(error);
  }
};

const getHold = async (req, res, next) => {
  try {
    const { error, value } = validate(
      holdIdSchema,
      req.params
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const data = await holdService.getHold(
      req.user.id,
      value.id
    );

    return res.status(200).json({
      success: true,
      message: "Hold fetched successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

const releaseHold = async (
  req,
  res,
  next
) => {
  try {
    const { error, value } = validate(
      holdIdSchema,
      req.params
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const data = await holdService.releaseHold(
      req.user.id,
      value.id
    );

    return res.status(200).json({
      success: true,
      message: "Hold released or already inactive",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  createHold,
  getHold,
  releaseHold,
};
