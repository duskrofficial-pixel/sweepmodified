/**
 * REST API Candlestick Fetching and Symbol Signal Evaluation.
 * Replaces the browser REST logic without DOM updates.
 */
const { runIndicatorSimulation } = require('./engine');
const { sendDiscordAlert } = require('./discord');
const { config } = require('./config');
const logger = require('./logger');

// In-memory cache for historical candles: { SYMBOL: [candle1, candle2, ...] }
const candleCache = {};

// Store last alerted timestamps to prevent duplicate alerts
// { SYMBOL: timestamp }
const lastAlertedTimestamps = {};

// Active state for rendering in console reports (e.g. status details)
const activeAssetsData = {};

/**
 * Runs the indicator simulation over a symbol's memory-cached candles.
 */
function evaluateSymbolFromCache(symbol, timeframe, source = "BINANCE", category = "Crypto") {
    const candles = candleCache[symbol] || [];
    const minRequiredWarmup = 30; // Mathematically sufficient for basic pivot detection

    if (candles.length < minRequiredWarmup) {
        const progress = `Building Cache (${candles.length}/${minRequiredWarmup})`;
        activeAssetsData[symbol] = {
            ...activeAssetsData[symbol],
            statusText: progress
        };
        logger.info(`Asset ${symbol} cache status: ${progress}`);
        return;
    }

    const sim = runIndicatorSimulation(
        candles,
        config.strategyParams.pL,
        config.strategyParams.pR,
        config.strategyParams.piL,
        config.strategyParams.piR,
        config.strategyParams.look
    );

    let status = "Idle";
    if (sim.waitingLong)  status = `Long Sweep (${sim.waitingLongBarsLeft} bars left)`;
    if (sim.waitingShort) status = `Short Sweep (${sim.waitingShortBarsLeft} bars left)`;

    const lastCandle = candles[candles.length - 1];
    const changePercent = ((lastCandle.close - lastCandle.open) / lastCandle.open) * 100;

    activeAssetsData[symbol] = {
        price: lastCandle.close,
        change: changePercent,
        statusText: status,
        source
    };

    // Live evaluation — check newly closed candle (candles.length - 2)
    const closedCandleIdx = candles.length - 2;
    const closedCandle = candles[closedCandleIdx];
    const closedTimestamp = closedCandle.timestamp;

    const hitLong  = sim.hitLongArr[closedCandleIdx];
    const hitShort = sim.hitShortArr[closedCandleIdx];

    if (lastAlertedTimestamps[symbol] === closedTimestamp) return;

    logger.info(`Scanning closed candle for ${symbol} [${source}] at ${closedCandle.time.toLocaleString()}`);

    if (hitLong) {
        logger.signal(`🚀 LONG SIGNAL → ${symbol} [${source}] at $${closedCandle.close}. Sending Discord alert...`);
        sendDiscordAlert(config.discordWebhookUrl, symbol, timeframe, true, closedCandle.close, source, category);
    } else if (hitShort) {
        logger.signal(`🔻 SHORT SIGNAL → ${symbol} [${source}] at $${closedCandle.close}. Sending Discord alert...`);
        sendDiscordAlert(config.discordWebhookUrl, symbol, timeframe, false, closedCandle.close, source, category);
    }

    lastAlertedTimestamps[symbol] = closedTimestamp;
}

/**
 * Initializes cache array placeholder (Startup Warmup only)
 */
async function evaluateSymbol(symbol, timeframe, isLiveTrigger = false, source = "BINANCE", category = "Crypto") {
    try {
        // Initialize an empty cache on startup
        candleCache[symbol] = [];
        activeAssetsData[symbol] = { statusText: "Waiting for WS...", source, price: 0, change: 0 };
        logger.info(`Initialized empty cache for ${symbol} [${source}]. Awaiting WebSocket ticks...`);
    } catch (e) {
        logger.error(`Error initializing ${symbol} [${source}]: ${e.message || e}`);
    }
}

/**
 * Handles live kline messages from WebSocket connection.
 * Updates the in-memory cache and triggers evaluation.
 */
function processLiveCandle(symbol, kline, source = "BINANCE", category = "Crypto", timeframe = "15m") {
    try {
        if (!candleCache[symbol]) {
            candleCache[symbol] = [];
        }

        // Parse kline properties for Binance (t, o, h, l, c, v) or Bybit (start, open, high, low, close, volume)
        const timestamp = parseInt(kline.start || kline.t);
        const open = parseFloat(kline.open || kline.o);
        const high = parseFloat(kline.high || kline.h);
        const low = parseFloat(kline.low || kline.l);
        const close = parseFloat(kline.close || kline.c);
        const volume = parseFloat(kline.volume || kline.v);

        const newCandle = {
            timestamp,
            open,
            high,
            low,
            close,
            volume,
            time: new Date(timestamp)
        };

        const cache = candleCache[symbol];
        const existingIdx = cache.findIndex(c => c.timestamp === timestamp);

        if (existingIdx !== -1) {
            // Update current candle details
            cache[existingIdx] = newCandle;
        } else {
            // Push new candle and sort ascending
            cache.push(newCandle);
            cache.sort((a, b) => a.timestamp - b.timestamp);
        }

        // Keep cache length capped at 500 candles
        while (cache.length > 500) {
            cache.shift();
        }

        // Trigger evaluation
        evaluateSymbolFromCache(symbol, timeframe, source, category);
    } catch (err) {
        logger.error(`Error processing live candle for ${symbol} [${source}]: ${err.message}`);
    }
}

module.exports = {
    evaluateSymbol,
    processLiveCandle,
    activeAssetsData
};
