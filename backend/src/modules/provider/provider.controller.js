const { sendSuccess } = require('../../utils/response');
const providerService = require('./provider.service');

async function getProfile(req, res, next) {
  try {
    const data = await providerService.getProfile(req.providerId);
    return sendSuccess(res, 200, 'Profile retrieved.', data);
  } catch (err) {
    return next(err);
  }
}

async function updateProfile(req, res, next) {
  try {
    const data = await providerService.updateProfile(req.providerId, req.body);
    return sendSuccess(res, 200, 'Profile updated.', data);
  } catch (err) {
    return next(err);
  }
}

async function getDashboard(req, res, next) {
  try {
    const data = await providerService.getDashboard(req.providerId, req.query);
    return sendSuccess(res, 200, 'Dashboard retrieved.', data);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getProfile,
  updateProfile,
  getDashboard,
};
