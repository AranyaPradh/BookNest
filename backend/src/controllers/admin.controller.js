
const {
  providerListSchema,
  providerIdSchema,
  adminGrantSchema
} = require("../validators/admin.validator");

const {
  listProviders,
  approveProvider,
  rejectProvider,
  grantAdminRole
} = require("../services/admin.service");

const validationError = (res, error) => {
  return res.status(400).json({
    success: false,
    message: "Validation failed",
    errors: error.details.map((item) => item.message)
  });
};

const getProviders = async (req, res, next) => {
  try {
    const { error, value } = providerListSchema.validate(
      req.query,
      { abortEarly: false }
    );

    if (error) {
      return validationError(res, error);
    }

    const data = await listProviders(value);

    return res.status(200).json({
      success: true,
      message: "Provider applications fetched successfully",
      data
    });

  } catch (error) {
    return next(error);
  }
};

const reviewApplication = (action, message) => {
  return async (req, res, next) => {
    try {
      const { error, value } = providerIdSchema.validate(
        req.params,
        { abortEarly: false }
      );

      if (error) {
        return validationError(res, error);
      }

      const data = await action(value.id);

      return res.status(200).json({
        success: true,
        message,
        data
      });

    } catch (error) {
      return next(error);
    }
  };
};

const approveApplication = reviewApplication(
  approveProvider,
  "Provider application approved successfully"
);

const rejectApplication = reviewApplication(
  rejectProvider,
  "Provider application rejected successfully"
);

const addAdministrator = async (req, res, next) => {
  try {
    const { error, value } = adminGrantSchema.validate(req.body, { abortEarly: false });
    if (error) return validationError(res, error);
    const data = await grantAdminRole(req.user.id, value);
    return res.status(200).json({
      success: true,
      message: "Administrator access granted successfully",
      data
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getProviders,
  approveApplication,
  rejectApplication,
  addAdministrator
};
