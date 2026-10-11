import { createApp } from "./app.js";
import { config } from "./config.js";
import { logOnchainCheck, logStartupCheck } from "./startupCheck.js";
const app = createApp();
app.listen(config.port, () => {
    console.log(`[LogTrip Backend] GPS Verification Server listening on port ${config.port}`);
    logStartupCheck();
    void logOnchainCheck();
});
