
const {
  workingHoursSchema,
} = require("../validators/working-hours.validator");

const {
  getWorkingHours,
  updateWorkingHours,
} = require("../services/working-hours.service");

// Format validation errors
const validationError = (res, error) => {
  return res.status(400).json({
    success: false,
    message: "Validation failed",
    errors: error.details.map((item) => item.message),
  });
};

// GET /api/v1/provider/working-hours
const getMyWorkingHours = async (req, res, next) => {
  try {
    const data = await getWorkingHours(req.user.id);

    return res.status(200).json({
      success: true,
      message: "Working hours fetched successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

// PUT /api/v1/provider/working-hours
const saveMyWorkingHours = async (req, res, next) => {
  try {
    const { error, value } = workingHoursSchema.validate(
      req.body ?? {},
      {
        abortEarly: false,
        convert: true,
        allowUnknown: false,
      }
    );

    if (error) {
      return validationError(res, error);
    }

    const data = await updateWorkingHours(
      req.user.id,
      value.intervals
    );

    return res.status(200).json({
      success: true,
      message: "Working hours updated successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getMyWorkingHours,
  saveMyWorkingHours,
};
