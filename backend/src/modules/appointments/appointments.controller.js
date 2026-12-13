const { sendSuccess } = require('../../utils/response');
const appointmentsService = require('./appointments.service');

async function addWalkIn(req, res, next) {
  try {
    const data = await appointmentsService.createAppointment({
      providerId: req.providerId,
      slotId: req.body.slot_id,
      userId: null,
      visitorName: req.body.visitor_name,
      visitorPhone: req.body.visitor_phone,
      source: 'walk_in',
    });

    return sendSuccess(res, 201, `Walk-in added. Token ${data.tokenNumber}.`, data);
  } catch (err) {
    return next(err);
  }
}

async function changeStatus(req, res, next) {
  try {
    const data = await appointmentsService.changeAppointmentStatus(
      req.providerId,
      req.params.id,
      req.body
    );

    return sendSuccess(res, 200, `Appointment marked as ${data.status}.`, data);
  } catch (err) {
    return next(err);
  }
}

async function listAppointments(req, res, next) {
  try {
    const data = await appointmentsService.listAppointments(req.providerId, req.query);
    return sendSuccess(res, 200, 'Appointments retrieved.', data);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listAppointments,
  addWalkIn,
  changeStatus,
};
