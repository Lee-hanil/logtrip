import { createApp } from "./app.js";
import { config } from "./config.js";
const app = createApp();
app.listen(config.port, () => {
    console.log(`[LogTrip Backend] GPS Verification Server listening on port ${config.port}`);
    console.log(`[LogTrip Backend] Chain ID: ${config.chainId}`);
    console.log(`[LogTrip Backend] Contract Address: ${config.contractAddress}`);
    console.log(`[LogTrip Backend] CORS Origin: ${config.corsOrigin}`);
});
