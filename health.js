const { testWebhookReachable, sendDiscordAlert } = require('./discord');
const { config } = require('./config');
const logger = require('./logger');

/**
 * Runs a set of verification steps before websocket connection.
 * Returns true if all checks succeed.
 */
async function runHealthCheck() {
    logger.system('Starting pre-flight system health checks...');

    // 1. Check Webhook Reachability
    logger.info('Checking Discord Webhook reachability...');
    const webhookReachable = await testWebhookReachable(config.discordWebhookUrl);
    if (!webhookReachable) {
        logger.error('CRITICAL: Discord Webhook URL is invalid or unreachable. Check your server settings or .env file.');
        return false;
    }
    logger.success('Discord Webhook reachable!');

    // 2. Send Startup Notification
    logger.info('Sending bot startup notification embed to Discord...');
    const notifySent = await sendDiscordAlert(
        config.discordWebhookUrl,
        '',
        config.timeframe,
        false,
        0,
        'SYSTEM',
        'SYSTEM',
        true
    );
    if (!notifySent) {
        logger.warning('Failed to dispatch startup notification message to Discord channel (ignoring).');
    }

    logger.success('All pre-flight system health checks passed successfully!');
    return true;
}

module.exports = { runHealthCheck };
