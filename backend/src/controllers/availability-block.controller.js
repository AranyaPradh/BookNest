
const {
  createAvailabilityBlockSchema,
  availabilityBlockIdSchema,
  listAvailabilityBlocksSchema,
} = require("../validators/availability-block.validator");

const availabilityBlockService = require(
  "../services/availability-block.service"
);

const validate = (schema, input) => {
  return schema.validate(input, {
    abortEarly: false,
    convert: true,
    allowUnknown: false,
    stripUnknown: false,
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

// POST /api/v1/provider/availability-blocks
const createAvailabilityBlock = async (
  req,
  res,
  next
) => {
  try {
    const { error, value } = validate(
      createAvailabilityBlockSchema,
      req.body ?? {}
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const block =
      await availabilityBlockService.createAvailabilityBlock(
        req.user.id,
        value
      );

    return res.status(201).json({
      success: true,
      message: "Availability block created successfully",
      data: block,
    });
  } catch (error) {
    return next(error);
  }
};

// GET /api/v1/provider/availability-blocks
const getAvailabilityBlocks = async (
  req,
  res,
  next
) => {
  try {
    const { error, value } = validate(
      listAvailabilityBlocksSchema,
      req.query
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const data =
      await availabilityBlockService.getAvailabilityBlocks(
        req.user.id,
        value
      );

    return res.status(200).json({
      success: true,
      message: "Availability blocks fetched successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

// DELETE /api/v1/provider/availability-blocks/:id
const deleteAvailabilityBlock = async (
  req,
  res,
  next
) => {
  try {
    const { error, value } = validate(
      availabilityBlockIdSchema,
      req.params
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const deleted =
      await availabilityBlockService.deleteAvailabilityBlock(
        req.user.id,
        value.id
      );

    return res.status(200).json({
      success: true,
      message: "Availability block removed successfully",
      data: deleted,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  createAvailabilityBlock,
  getAvailabilityBlocks,
  deleteAvailabilityBlock,
};
