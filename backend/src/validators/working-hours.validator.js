
const Joi = require("joi");

// Accept HH:mm or HH:mm:ss
const timeSchema = Joi.string()
  .pattern(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/)
  .required()
  .messages({
    "string.pattern.base":
      "Time must use 24-hour HH:mm or HH:mm:ss format",
  });

// Convert time to seconds for easy comparison
const toSeconds = (time) => {
  const [hours, minutes, seconds = 0] =
    time.split(":").map(Number);

  return hours * 3600 + minutes * 60 + seconds;
};

// Individual working interval
const workingIntervalSchema = Joi.object({
  day_of_week: Joi.number()
    .integer()
    .min(0)
    .max(6)
    .required(),

  start_time: timeSchema,

  end_time: timeSchema,

  is_active: Joi.boolean().default(true),
});

// Complete weekly schedule
const workingHoursSchema = Joi.object({
  intervals: Joi.array()
    .items(workingIntervalSchema)
    .max(56)
    .required()
    .custom((intervals, helpers) => {
      const activeByDay = new Map();

      for (const interval of intervals) {
        const start = toSeconds(interval.start_time);
        const end = toSeconds(interval.end_time);

        // Start must be before end
        if (start >= end) {
          return helpers.message(
            `Invalid time range on day ${interval.day_of_week}: start_time must be before end_time`
          );
        }

        // Inactive intervals do not block availability
        if (!interval.is_active) continue;

        const day = interval.day_of_week;

        if (!activeByDay.has(day)) {
          activeByDay.set(day, []);
        }

        activeByDay.get(day).push({ start, end });
      }

      // Check overlapping active intervals per day
      for (const [day, ranges] of activeByDay) {
        ranges.sort((a, b) => a.start - b.start);

        for (let i = 1; i < ranges.length; i++) {
          if (ranges[i].start < ranges[i - 1].end) {
            return helpers.message(
              `Overlapping working intervals found for day ${day}`
            );
          }
        }
      }

      return intervals;
    }),
});

module.exports = {
  workingHoursSchema,
};
