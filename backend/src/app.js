const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const env = require('./config/env');
const authRoutes = require('./modules/auth/auth.routes');
const providerRoutes = require('./modules/provider/provider.routes');
const servicesRoutes = require('./modules/services/services.routes');
const slotsRoutes = require('./modules/slots/slots.routes');
const appointmentsRoutes = require('./modules/appointments/appointments.routes');
const errorHandler = require('./middleware/errorHandler');
const { sendSuccess, sendError } = require('./utils/response');

const app = express();

app.use(
  cors({
    origin: env.corsOrigin,
    credentials: true,
  })
);
app.use(express.json());
app.use(cookieParser());

app.get('/api/health', (req, res) => {
  sendSuccess(res, 200, 'OK');
});

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/provider/services', servicesRoutes);
app.use('/api/v1/provider/slots', slotsRoutes);
app.use('/api/v1/provider/appointments', appointmentsRoutes);
app.use('/api/v1/provider', providerRoutes);

app.use((req, res) => {
  sendError(res, 404, 'Route not found');
});

app.use(errorHandler);

module.exports = app;
