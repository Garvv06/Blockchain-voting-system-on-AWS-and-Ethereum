// Default runtime config for local development (served by the backend in Docker).
// For AWS, scripts/build-frontend-aws.sh or amplify.yml overwrites this file with:
// window.APP_CONFIG = { mode: "aws", apiUrl, region, userPoolId, userPoolClientId, explorerTxUrl, networkName };
window.APP_CONFIG = window.APP_CONFIG || { mode: "local", apiUrl: "/api", explorerTxUrl: "", networkName: "Local Hardhat Ethereum" };
