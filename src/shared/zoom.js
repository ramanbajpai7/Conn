'use strict';
// The Interface size setting. A step is what the person picks and sees
// (100%, 110%...); what is drawn is the step times ZOOM_BASE, because the
// shell at a true 100% read too small. Main moves old files onto the base
// (settings.js normalize) and the renderer draws with it (app.js drawZoom).
const ZOOM_STEPS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5];
const ZOOM_BASE = 1.1;

const nearestStep = (z) => ZOOM_STEPS.reduce((best, s) => (Math.abs(s - z) < Math.abs(best - z) ? s : best), 1);

module.exports = { ZOOM_STEPS, ZOOM_BASE, nearestStep };
