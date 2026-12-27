const path = require("path");
const fs = require("fs");
const express = require("express");
const nodemailer = require("nodemailer");
const cron = require("node-cron");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 3000;
const reminderTime = process.env.REMINDER_TIME || "09:00";
const remindersFile = path.join(__dirname, "data", "reminders.json");
const scheduledJobs = new Map();

app.use(express.json({ limit: "100kb" }));
app.use(express.static(__dirname));

function readReminders() {
  try {
    return JSON.parse(fs.readFileSync(remindersFile, "utf8"));
  } catch {
    return [];
  }
}

function writeReminders(reminders) {
  fs.mkdirSync(path.dirname(remindersFile), { recursive: true });
  fs.writeFileSync(remindersFile, JSON.stringify(reminders, null, 2));
}

function scheduleExactTaskReminder(task) {
  const jobKey = `${task.recipient}:${task.taskId}`;
  scheduledJobs.get(jobKey)?.stop();
  scheduledJobs.delete(jobKey);

  if (task.completed || !task.dueDate || !task.dueTime) return;

  const due = new Date(`${task.dueDate}T${task.dueTime}:00`);
  if (Number.isNaN(due.getTime()) || due.getTime() <= Date.now()) return;

  const [hour, minute] = task.dueTime.split(":");
  const cronExpression = `${Number(minute)} ${Number(hour)} ${due.getDate()} ${due.getMonth() + 1} *`;
  const job = cron.schedule(cronExpression, async () => {
    try {
      await sendMail({
        to: task.recipient,
        subject: `Task reminder: ${task.title}`,
        text: `Reminder: "${task.title}" is due now (${formatTaskDate(task)}).\nPriority: ${task.priority}\n\n${task.description}`,
        html: `<h2>Task reminder</h2><p><strong>${escapeHtml(task.title)}</strong></p><p><strong>Due:</strong> ${escapeHtml(formatTaskDate(task))}</p><p><strong>Priority:</strong> ${escapeHtml(task.priority)}</p>${task.description ? `<p>${escapeHtml(task.description)}</p>` : ""}`,
      });
    } catch (error) {
      console.error(`Exact reminder email failed for ${task.recipient}:`, error.message);
    } finally {
      job.stop();
      scheduledJobs.delete(jobKey);
    }
  });

  scheduledJobs.set(jobKey, job);
}

function createTransport() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return null;
  }
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || "false") === "true",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

async function sendMail({ to, subject, text, html }) {
  const transporter = createTransport();
  if (!transporter) throw new Error("SMTP configuration is missing");

  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to,
    subject,
    text,
    html,
  });
}

function formatTaskDate(task) {
  if (!task.dueDate) return "No due date";
  const due = new Date(`${task.dueDate}T${task.dueTime || "00:00"}:00`);
  if (Number.isNaN(due.getTime())) return task.dueDate;
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: task.dueTime ? "short" : undefined,
  }).format(due);
}

app.post("/api/notifications/task-created", async (req, res) => {
  const { recipient, task } = req.body;
  if (!recipient || !task?.title) {
    return res.status(400).json({ error: "Recipient and task title are required" });
  }

  try {
    await sendMail({
      to: recipient,
      subject: `New task: ${task.title}`,
      text: `Your task "${task.title}" was created.\nDue: ${formatTaskDate(task)}\nPriority: ${task.priority || "medium"}\n\n${task.description || ""}`,
      html: `<h2>New task created</h2><p><strong>${escapeHtml(task.title)}</strong></p><p><strong>Due:</strong> ${escapeHtml(formatTaskDate(task))}</p><p><strong>Priority:</strong> ${escapeHtml(task.priority || "medium")}</p>${task.description ? `<p>${escapeHtml(task.description)}</p>` : ""}`,
    });
    res.json({ sent: true });
  } catch (error) {
    console.error("Task notification email failed:", error.message);
    res.status(502).json({ error: "Email notification failed" });
  }
});

app.post("/api/tasks/reminders", (req, res) => {
  const { recipient, task } = req.body;
  if (!recipient || !task?.id) {
    return res.status(400).json({ error: "Recipient and task are required" });
  }

  const reminders = readReminders();
  const existingIndex = reminders.findIndex((item) => item.taskId === task.id && item.recipient === recipient);
  const reminder = {
    taskId: task.id,
    recipient,
    title: task.title,
    description: task.description || "",
    dueDate: task.dueDate || "",
    dueTime: task.dueTime || "",
    priority: task.priority || "medium",
    completed: Boolean(task.completed),
  };

  if (existingIndex === -1) reminders.push(reminder);
  else reminders[existingIndex] = reminder;

  writeReminders(reminders);
  scheduleExactTaskReminder(reminder);
  res.json({ saved: true });
});

app.delete("/api/tasks/reminders/:taskId", (req, res) => {
  const { recipient } = req.body;
  if (!recipient) return res.status(400).json({ error: "Recipient is required" });

  const reminders = readReminders().filter(
    (item) => !(item.taskId === req.params.taskId && item.recipient === recipient),
  );
  writeReminders(reminders);
  scheduledJobs.get(`${recipient}:${req.params.taskId}`)?.stop();
  scheduledJobs.delete(`${recipient}:${req.params.taskId}`);
  res.json({ deleted: true });
});

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function validReminderTime(time) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}

if (!validReminderTime(reminderTime)) {
  console.error(`Invalid REMINDER_TIME "${reminderTime}". Use HH:MM, for example 09:00.`);
  process.exit(1);
}

const [hour, minute] = reminderTime.split(":");
cron.schedule(`${Number(minute)} ${Number(hour)} * * *`, async () => {
  const today = new Date();
  const todayKey = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0"),
  ].join("-");

  for (const task of readReminders()) {
    if (task.completed || !task.dueDate || task.dueDate < todayKey) continue;
    try {
      await sendMail({
        to: task.recipient,
        subject: `Upcoming task: ${task.title}`,
        text: `Reminder: "${task.title}" is due ${formatTaskDate(task)}.\nPriority: ${task.priority}\n\n${task.description}`,
        html: `<h2>Upcoming task reminder</h2><p><strong>${escapeHtml(task.title)}</strong></p><p><strong>Due:</strong> ${escapeHtml(formatTaskDate(task))}</p><p><strong>Priority:</strong> ${escapeHtml(task.priority)}</p>${task.description ? `<p>${escapeHtml(task.description)}</p>` : ""}`,
      });
    } catch (error) {
      console.error(`Reminder email failed for ${task.recipient}:`, error.message);
    }
  }
});

for (const reminder of readReminders()) {
  scheduleExactTaskReminder(reminder);
}

app.listen(PORT, () => {
  console.log(`Taskflow server running at http://localhost:${PORT}`);
  console.log(`Daily reminders are scheduled at ${reminderTime}`);
});
