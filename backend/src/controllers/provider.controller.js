const {
  providerApplicationSchema
} = require("../validators/provider.validator");

const {
  applyProvider,
  getMyProvider
} = require("../services/provider.service");

const submitApplication = async (req, res, next) => {
  try {
    const { error, value } =
      providerApplicationSchema.validate(
        req.body ?? {},
        {
          abortEarly: false,
          stripUnknown: false
        }
      );

    if (error) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: error.details.map(
          (item) => item.message
        )
      });
    }

    const provider = await applyProvider(
      req.user.id,
      value
    );

    return res.status(201).json({
      success: true,
      message: "Provider application submitted successfully",
      data: provider
    });

  } catch (error) {
    next(error);
  }
};

const getMyApplication = async (req, res, next) => {
  try {
    const provider = await getMyProvider(req.user.id);

    return res.status(200).json({
      success: true,
      message: "Provider application fetched successfully",
      data: provider
    });

  } catch (error) {
    next(error);
  }
};

module.exports = {
  submitApplication,
  getMyApplication
};
