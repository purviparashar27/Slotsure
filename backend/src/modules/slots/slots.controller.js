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

async function closeSlot(req, res, next) {
  try {
    const data = await slotsService.closeSlot(req.providerId, req.params.id, req.body);
    return sendSuccess(
      res,
      200,
      `Slot closed. ${data.appointmentsCancelled} appointment(s) cancelled.`,
      data
    );
  } catch (err) {
    return next(err);
  }
}

async function closeDay(req, res, next) {
  try {
    const data = await slotsService.closeDay(req.providerId, req.params.id, req.body);
    return sendSuccess(
      res,
      200,
      `Day closed. ${data.slotsClosed} slot(s) closed, ${data.appointmentsCancelled} appointment(s) cancelled.`,
      data
    );
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listSlots,
  closeSlot,
  closeDay,
};
