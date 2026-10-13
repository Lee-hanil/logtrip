import { createApp } from "./app.js";
import { config } from "./config.js";
import { logStartupCheck } from "./startupCheck.js";
const app = createApp();
app.listen(config.port, () => {
    console.log(`[LogTrip Backend] API server listening on port ${config.port}`);
    logStartupCheck();
});
