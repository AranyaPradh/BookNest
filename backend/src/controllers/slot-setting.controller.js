
const {
  serviceIdSchema,
  slotSettingSchema,
} = require("../validators/slot-setting.validator");

const {
  getSlotSettings,
  saveSlotSettings,
} = require("../services/slot-setting.service");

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
    errors: error.details.map((item) => item.message),
  });
};

// GET /api/v1/provider/services/:serviceId/slot-settings
const getMySlotSettings = async (req, res, next) => {
  try {
    const { error, value } = validate(
      serviceIdSchema,
      req.params
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const data = await getSlotSettings(
      req.user.id,
      value.serviceId
    );

    return res.status(200).json({
      success: true,
      message: "Slot settings fetched successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

// PUT /api/v1/provider/services/:serviceId/slot-settings
const saveMySlotSettings = async (req, res, next) => {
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
      slotSettingSchema,
      req.body ?? {}
    );

    if (bodyResult.error) {
      return sendValidationError(
        res,
        bodyResult.error
      );
    }

    const data = await saveSlotSettings(
      req.user.id,
      idResult.value.serviceId,
      bodyResult.value
    );

    return res.status(200).json({
      success: true,
      message: "Slot settings saved successfully",
      data,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getMySlotSettings,
  saveMySlotSettings,
};
