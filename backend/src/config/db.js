const { Sequelize } = require("sequelize");
const env = require("./env");
const config = require("./config");

const sequelize = new Sequelize(config[env.NODE_ENV]);

module.exports = sequelize;
