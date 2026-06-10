"use strict";
const router = require("express").Router();
const { auth } = require("../middleware/auth");
const supabase = require("../config/supabase");

const MAX_TEXT_LEN = 1000;
const HISTORY_DEFAULT_LIMIT = 50;
const HISTORY_MAX_LIMIT = 100;
const ACTIVE_STATUSES = new Set(["accepted", "in_progress"]);

function isValidUUID(v) {
  return (
    typeof v === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
  );
}

async function fetchRideForParticipant(rideId, userId) {
  const { data: ride, error } = await supabase
    .from("rides")
    .select("id, passenger_uuid, driver_id, status")
    .eq("id", rideId)
    .single();

  if (error || !ride) return { ride: null, notFound: true, isParticipant: false };

  const isParticipant =
    ride.passenger_uuid === userId || ride.driver_id === userId;

  return { ride, notFound: false, isParticipant };
}

// GET /api/chat/:rideId — message history (oldest first, non-deleted only)
router.get("/:rideId", auth, async (req, res) => {
  try {
    const { rideId } = req.params;
    const userId = req.user.userId;

    if (!isValidUUID(rideId)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: "rideId must be a valid UUID",
      });
    }

    const rawLimit = parseInt(req.query.limit, 10);
    const limit = Number.isNaN(rawLimit)
      ? HISTORY_DEFAULT_LIMIT
      : Math.min(Math.max(rawLimit, 1), HISTORY_MAX_LIMIT);

    const { ride, notFound, isParticipant } =
      await fetchRideForParticipant(rideId, userId);

    if (notFound) {
      return res.status(404).json({
        success: false,
        error: "RIDE_NOT_FOUND",
        message: "Ride not found",
      });
    }
    if (!isParticipant) {
      return res.status(403).json({
        success: false,
        error: "UNAUTHORIZED",
        message: "You are not a participant of this ride",
      });
    }

    let query = supabase
      .from("chat_messages")
      .select("id, ride_id, sender_uuid, text, is_deleted, created_at")
      .eq("ride_id", rideId)
      .eq("is_deleted", false)
      .order("created_at", { ascending: true })
      .limit(limit);

    if (req.query.before) {
      query = query.lt("created_at", req.query.before);
    }

    const { data: messages, error: msgsErr } = await query;

    if (msgsErr) {
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to fetch messages",
      });
    }

    const list = messages || [];
    res.json({ success: true, messages: list, count: list.length });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// POST /api/chat/:rideId — send a message
router.post("/:rideId", auth, async (req, res) => {
  try {
    const { rideId } = req.params;
    const userId = req.user.userId;

    if (!isValidUUID(rideId)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: "rideId must be a valid UUID",
      });
    }

    const rawText = req.body?.text;

    if (rawText === undefined || rawText === null) {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: "text is required",
      });
    }
    if (typeof rawText !== "string") {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: "text must be a string",
      });
    }

    const text = rawText.trim();

    if (text.length === 0) {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: "text cannot be empty",
      });
    }
    if (text.length > MAX_TEXT_LEN) {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: `text must be ${MAX_TEXT_LEN} characters or fewer`,
      });
    }

    const { ride, notFound, isParticipant } =
      await fetchRideForParticipant(rideId, userId);

    if (notFound) {
      return res.status(404).json({
        success: false,
        error: "RIDE_NOT_FOUND",
        message: "Ride not found",
      });
    }
    if (!isParticipant) {
      return res.status(403).json({
        success: false,
        error: "UNAUTHORIZED",
        message: "You are not a participant of this ride",
      });
    }
    if (!ACTIVE_STATUSES.has(ride.status)) {
      return res.status(400).json({
        success: false,
        error: "RIDE_NOT_ACTIVE",
        message: "You can only send messages during an active ride",
      });
    }

    const { data: message, error: insertErr } = await supabase
      .from("chat_messages")
      .insert({ ride_id: rideId, sender_uuid: userId, text })
      .select()
      .single();

    if (insertErr) {
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to send message",
      });
    }

    req.app.get("io")?.to(`ride_${rideId}`).emit("new_message", message);

    res.status(201).json({ success: true, message });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

// DELETE /api/chat/:rideId/messages/:messageId — soft-delete own message
router.delete("/:rideId/messages/:messageId", auth, async (req, res) => {
  try {
    const { rideId, messageId } = req.params;
    const userId = req.user.userId;

    if (!isValidUUID(rideId)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: "rideId must be a valid UUID",
      });
    }
    if (!isValidUUID(messageId)) {
      return res.status(400).json({
        success: false,
        error: "INVALID_INPUT",
        message: "messageId must be a valid UUID",
      });
    }

    const { data: message, error: fetchErr } = await supabase
      .from("chat_messages")
      .select("id, ride_id, sender_uuid, is_deleted")
      .eq("id", messageId)
      .single();

    if (fetchErr || !message) {
      return res.status(404).json({
        success: false,
        error: "MESSAGE_NOT_FOUND",
        message: "Message not found",
      });
    }
    if (message.ride_id !== rideId) {
      return res.status(404).json({
        success: false,
        error: "MESSAGE_NOT_FOUND",
        message: "Message not found in this ride",
      });
    }
    if (message.sender_uuid !== userId) {
      return res.status(403).json({
        success: false,
        error: "UNAUTHORIZED",
        message: "You can only delete your own messages",
      });
    }

    const { error: updateErr } = await supabase
      .from("chat_messages")
      .update({ is_deleted: true, deleted_at: new Date().toISOString() })
      .eq("id", messageId);

    if (updateErr) {
      return res.status(500).json({
        success: false,
        error: "SERVER_ERROR",
        message: "Failed to delete message",
      });
    }

    req.app.get("io")?.to(`ride_${rideId}`).emit("message_deleted", {
      message_id: messageId,
      ride_id: rideId,
    });

    res.json({ success: true });
  } catch {
    res.status(500).json({ success: false, error: "SERVER_ERROR", message: "Internal server error" });
  }
});

module.exports = router;
