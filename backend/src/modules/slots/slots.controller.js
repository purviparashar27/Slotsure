const { sendSuccess } = require('../../utils/response');
const slotsService = require('./slots.service');

async function listSlots(req, res, next) {
  try {
    const { service_id: serviceId, date } = req.query;
    const data = await slotsService.listSlots(req.providerId, serviceId, date);
    return sendSuccess(res, 200, 'Slots retrieved.', data);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listSlots,
};
