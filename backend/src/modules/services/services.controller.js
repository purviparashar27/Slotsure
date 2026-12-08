const { sendSuccess } = require('../../utils/response');
const servicesService = require('./services.service');

async function listServices(req, res, next) {
  try {
    const data = await servicesService.listServices(req.providerId, req.query);
    return sendSuccess(res, 200, 'Services retrieved.', data);
  } catch (err) {
    return next(err);
  }
}

async function createService(req, res, next) {
  try {
    const data = await servicesService.createService(req.providerId, req.body);
    return sendSuccess(res, 201, 'Service created.', data);
  } catch (err) {
    return next(err);
  }
}

async function updateService(req, res, next) {
  try {
    const data = await servicesService.updateService(
      req.providerId,
      req.params.id,
      req.body
    );
    return sendSuccess(
      res,
      200,
      'Service updated. Changes apply to slots generated from now on.',
      data
    );
  } catch (err) {
    return next(err);
  }
}

async function toggleServiceActive(req, res, next) {
  try {
    const data = await servicesService.toggleServiceActive(
      req.providerId,
      req.params.id,
      req.body.is_active
    );
    const actionLabel = data.isActive ? 'activated' : 'deactivated';
    return sendSuccess(
      res,
      200,
      `Service ${actionLabel}. ${data.upcomingBookedCount} upcoming booking(s) remain active.`,
      data
    );
  } catch (err) {
    return next(err);
  }
}

async function getSchedule(req, res, next) {
  try {
    const data = await servicesService.getSchedule(req.providerId, req.params.id);
    return sendSuccess(res, 200, 'Schedule retrieved.', data);
  } catch (err) {
    return next(err);
  }
}

async function replaceSchedule(req, res, next) {
  try {
    const data = await servicesService.replaceSchedule(
      req.providerId,
      req.params.id,
      req.body.sessions
    );
    return sendSuccess(res, 200, 'Schedule saved and slots generated.', data);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listServices,
  createService,
  updateService,
  toggleServiceActive,
  getSchedule,
  replaceSchedule,
};
