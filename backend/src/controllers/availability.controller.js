
const {
  availabilityCheckSchema,
} = require("../validators/availability.validator");

const {
  checkAvailability,
} = require("../services/availability.service");

// POST /api/v1/availability/check
const checkServiceAvailability = async (
  req,
  res,
  next
) => {
  try {
    const { error, value } =
      availabilityCheckSchema.validate(
        req.body ?? {},
        {
          abortEarly: false,
          convert: true,
          allowUnknown: false,
        }
      );

    if (error) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: error.details.map(
          (item) => item.message
        ),
      });
    }

    const data = await checkAvailability(value);

    return res.status(200).json({
      success: true,
      message: "Service availability fetched successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  checkServiceAvailability,
};
