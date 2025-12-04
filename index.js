const { Client, GatewayIntentBits, Partials } = require("discord.js");
require("dotenv").config();

/* ===============================
            CONFIG
================================*/
const LOG_CHANNEL_ID = "1445478590270537811";     // Log channel ID
const TIME_WINDOW = 60 * 1000;                         // 60 seconds
const TIMEOUT_DURATION = 15 * 60 * 1000;               // 15 minutes timeout
const CLEANUP_INTERVAL_HOURS = 24;                     // Run cleanup daily
const SPAM_DATA_EXPIRY = 15 * 60 * 1000;               // Remove old data

// TEXT SPAM POLICY
const TEXT_WARN_AT = 3;
const TEXT_PUNISH_AT = 4;

// MENTION SPAM
const MENTION_WARN_AT = 2;
const MENTION_PUNISH_AT = 3;

// LINK SPAM
const LINK_WARN_AT = 2;
const LINK_PUNISH_AT = 3;
/* ===============================
       END CONFIG
================================*/

const userMessageData = new Map();
const userMentionData = new Map();
const userLinkData = new Map();
const linkRegex = /(https?:\/\/[^\s]+)/gi;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel],
});

client.on("ready", async () => {
  console.log(`Bot logged in as: ${client.user.tag}`);

  try {
    const logCh = await client.channels.fetch(LOG_CHANNEL_ID);
    console.log("Log channel fetch OK:", logCh.name);
  } catch {
    console.log("❌ Bot cannot access log channel! Check permissions.");
  }

  setInterval(cleanupOldData, CLEANUP_INTERVAL_HOURS * 3600 * 1000);
  console.log("Daily cleanup activated.");
});

/* ============================
       CLEANUP OLD DATA
===============================*/
function cleanupOldData() {
  const now = Date.now();
  [userMessageData, userMentionData, userLinkData].forEach(map => {
    for (const [key, data] of map) {
      if (now - data.time > SPAM_DATA_EXPIRY) map.delete(key);
    }
  });
  console.log("Cleanup executed.");
}

/* ============================
         AUTO DELETE
===============================*/
function deleteLater(msg, delay = 2 * 60 * 1000) {
  setTimeout(() => {
    if (msg && msg.deletable) msg.delete().catch(() => {});
  }, delay);
}

/* ============================
      SEND WARNING MESSAGE
===============================*/
async function sendWarning(channel, userId) {
  const warnMsg = await channel.send(
    `⚠️ <@${userId}> Please stop repeating the same content. This is considered spam.`
  );

  deleteLater(warnMsg);
}

/* ============================
       APPLY PUNISHMENT
===============================*/
async function applyPunishment(message, userId, logText, spamContent, channelsSet) {

    // 1) SEND PUNISHMENT MESSAGE FIRST (visible immediately)
    const punishMsg = await message.channel.send(
      `⛔ <@${userId}> You have been timed out for **15 minutes** due to repeated spam. All related messages have been removed.`
    );
  
    // Auto delete punishment message after 2 minutes
    setTimeout(() => {
      if (punishMsg.deletable) {
        punishMsg.delete().catch(() => {});
      }
    }, 2 * 60 * 1000);
  
  
    // 2) DELETE SPAM MESSAGES (AFTER punishment message is sent)
    try {
      for (const channelId of channelsSet) {
        const channel = await message.guild.channels.fetch(channelId).catch(() => null);
        if (!channel) continue;
  
        const msgs = await channel.messages.fetch({ limit: 50 });
  
        const toDelete = msgs.filter(m =>
          m.author.id === userId &&
          (
            m.content.trim() === spamContent ||      // exact match (text spam)
            m.content.includes(spamContent)          // link spam (fixed)
          )
        );
  
        for (const msg of toDelete.values()) {
          await msg.delete().catch(() => {});
        }
      }
    } catch (err) {
      console.error("Deleting spam messages failed:", err);
    }
  
  
    // 3) APPLY TIMEOUT
    try {
      await message.member.timeout(TIMEOUT_DURATION, "Repeated spam detected");
    } catch (err) {
      console.error("Timeout failed:", err);
    }
  
  
    // 4) LOG TO ADMIN
    try {
      const logChannel = await message.guild.channels.fetch(LOG_CHANNEL_ID).catch(() => null);
      if (logChannel) logChannel.send(logText).catch(() => {});
    } catch (err) {
      console.error("Log error:", err);
    }
  
  
    // 5) DM USER
    try {
      await message.author.send(
        `⛔ Your repeated spam triggered punishment. All related messages were deleted and you received a **15-minute timeout**.`
      );
    } catch {}
  
    console.log("Punishment executed.");
  }
  

/* ============================
        MESSAGE HANDLER
===============================*/
client.on("messageCreate", async (message) => {
  if (message.author.bot) return;
  if (!message.guild) return;

  const userId = message.author.id;
  const content = message.content.trim();
  const now = Date.now();

  const mentions = message.mentions.users.size + message.mentions.roles.size;
  const containsLink = content.match(linkRegex)?.[0] || null;

  /* ============================
        TEXT SPAM CHECK
  ============================*/
  let msgData = userMessageData.get(userId) || {
    content: "", count: 0, warn: false, channels: new Set(), time: now,
  };

  if (now - msgData.time > TIME_WINDOW)
    msgData = { content: "", count: 0, warn: false, channels: new Set(), time: now };

  msgData.time = now;

  if (msgData.content === content) {
    msgData.count++;
    msgData.channels.add(message.channel.id);
  } else {
    msgData.content = content;
    msgData.count = 1;
    msgData.warn = false;
    msgData.channels = new Set([message.channel.id]);
  }

  userMessageData.set(userId, msgData);

  if (msgData.count === TEXT_WARN_AT && !msgData.warn) {
    msgData.warn = true;
    return sendWarning(message.channel, userId);
  }

  if (msgData.count >= TEXT_PUNISH_AT) {
    const logText = `🚨 **Text Spam Detected**
User: <@${userId}> (${message.author.tag})
Message:
\`\`\`${content}\`\`\``;

    await applyPunishment(message, userId, logText, msgData.content, msgData.channels);
    userMessageData.delete(userId);
    return;
  }

  /* ============================
        MENTION SPAM CHECK
  ============================*/
  if (mentions > 0) {
    let mentionData = userMentionData.get(userId) || {
      lastContent: "", count: 0, warned: false, channels: new Set(), time: now,
    };

    if (now - mentionData.time > TIME_WINDOW)
      mentionData = { lastContent: "", count: 0, warned: false, channels: new Set(), time: now };

    mentionData.time = now;

    if (mentionData.lastContent === content) {
      mentionData.count++;
      mentionData.channels.add(message.channel.id);
    } else {
      mentionData.lastContent = content;
      mentionData.count = 1;
      mentionData.warned = false;
      mentionData.channels = new Set([message.channel.id]);
    }

    userMentionData.set(userId, mentionData);

    if (mentionData.count === MENTION_WARN_AT && !mentionData.warned) {
      mentionData.warned = true;
      return sendWarning(message.channel, userId);
    }

    if (mentionData.count >= MENTION_PUNISH_AT) {
      const logText = `🚨 **Mention Spam Detected**
User: <@${userId}> (${message.author.tag})
Message:
\`\`\`${content}\`\`\``;

      await applyPunishment(
        message,
        userId,
        logText,
        mentionData.lastContent,
        mentionData.channels
      );
      userMentionData.delete(userId);
      return;
    }
  }

  /* ============================
        LINK SPAM CHECK
  ============================*/
  if (containsLink) {
    let linkData = userLinkData.get(userId) || {
      link: "", count: 0, warned: false, channels: new Set(), time: now,
    };

    if (now - linkData.time > TIME_WINDOW)
      linkData = { link: "", count: 0, warned: false, channels: new Set(), time: now };

    linkData.time = now;

    if (linkData.link === containsLink) {
      linkData.count++;
      linkData.channels.add(message.channel.id);
    } else {
      linkData.link = containsLink;
      linkData.count = 1;
      linkData.warned = false;
      linkData.channels = new Set([message.channel.id]);
    }

    userLinkData.set(userId, linkData);

    if (linkData.count === LINK_WARN_AT && !linkData.warned) {
      linkData.warned = true;
      return sendWarning(message.channel, userId);
    }

    if (linkData.count >= LINK_PUNISH_AT) {
      const logText = `🚨 **Link Spam Detected**
User: <@${userId}> (${message.author.tag})
Link: ${linkData.link}`;

      await applyPunishment(message, userId, logText, linkData.link, linkData.channels);
      userLinkData.delete(userId);
      return;
    }
  }
});

client.login(process.env.TOKEN);
