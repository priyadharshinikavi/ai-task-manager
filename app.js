const STORAGE = {
  users: "taskflow_users",
  session: "taskflow_session",
  tasks: "taskflow_tasks",
  theme: "taskflow_theme",
};

const $ = (selector) => document.querySelector(selector);
const authView = $("#authView");
const appView = $("#appView");
let authMode = "login";
let currentUser = null;
let activeFilter = "all";

function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function createId() {
  return globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function escapeHtml(value) {
  const node = document.createElement("div");
  node.textContent = value;
  return node.innerHTML;
}

function showToast(message) {
  const toast = $("#toast");
  toast.querySelector("span").textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2400);
}

function setAuthMode(mode) {
  authMode = mode;
  const isLogin = mode === "login";
  $("#loginTab").classList.toggle("active", isLogin);
  $("#registerTab").classList.toggle("active", !isLogin);
  $("#nameField").classList.toggle("d-none", isLogin);
  $("#forgotPassword").classList.toggle("d-none", !isLogin);
  $("#authTitle").textContent = isLogin ? "Welcome back" : "Create your account";
  $("#authSubtitle").textContent = isLogin ? "Sign in to continue to your workspace" : "Start organizing your tasks today";
  $("#authSubmit").innerHTML = isLogin ? 'Sign in <i class="bi bi-arrow-right"></i>' : 'Create account <i class="bi bi-arrow-right"></i>';
  $("#passwordInput").autocomplete = isLogin ? "current-password" : "new-password";
  $("#authFooterText").textContent = isLogin ? "New to Taskflow?" : "Already have an account?";
  $("#authFooterAction").textContent = isLogin ? "Create an account" : "Sign in";
  $("#authError").classList.add("d-none");
}

$("#loginTab").addEventListener("click", () => setAuthMode("login"));
$("#registerTab").addEventListener("click", () => setAuthMode("register"));
$("#authFooterAction").addEventListener("click", () => setAuthMode(authMode === "login" ? "register" : "login"));

$("#togglePassword").addEventListener("click", () => {
  const input = $("#passwordInput");
  const showing = input.type === "text";
  input.type = showing ? "password" : "text";
  $("#togglePassword").innerHTML = `<i class="bi ${showing ? "bi-eye" : "bi-eye-slash"}"></i>`;
  $("#togglePassword").setAttribute("aria-label", showing ? "Show password" : "Hide password");
});

$("#authForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("#nameInput").value.trim();
  const email = $("#emailInput").value.trim().toLowerCase();
  const password = $("#passwordInput").value;
  const error = $("#authError");

  if (!email || !password || (authMode === "register" && !name)) {
    error.textContent = "Please complete all required fields.";
    error.classList.remove("d-none");
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    error.textContent = "Please enter a valid email address.";
    error.classList.remove("d-none");
    return;
  }
  if (password.length < 6) {
    error.textContent = "Password must be at least 6 characters.";
    error.classList.remove("d-none");
    return;
  }

  const users = read(STORAGE.users, []);
  if (authMode === "register") {
    if (users.some((user) => user.email === email)) {
      error.textContent = "An account with this email already exists.";
      error.classList.remove("d-none");
      return;
    }
    const user = { id: createId(), name, email, password };
    users.push(user);
    write(STORAGE.users, users);
    write(STORAGE.session, user.id);
    openApp(user);
    showToast("Account created successfully");
  } else {
    const user = users.find((item) => item.email === email && item.password === password);
    if (!user) {
      error.textContent = "Incorrect email or password.";
      error.classList.remove("d-none");
      return;
    }
    write(STORAGE.session, user.id);
    openApp(user);
    showToast("Welcome back!");
  }
});

function openApp(user) {
  currentUser = user;
  authView.classList.add("d-none");
  appView.classList.remove("d-none");
  $("#profileName").textContent = user.name;
  $("#profileEmail").textContent = user.email;
  $("#profileAvatar").textContent = user.name.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  renderTasks();
  $("#authForm").reset();
}

function getTasks() {
  return read(STORAGE.tasks, []).filter((task) => task.userId === currentUser.id);
}

function saveTasksForUser(tasks) {
  const allTasks = read(STORAGE.tasks, []);
  const others = allTasks.filter((task) => task.userId !== currentUser.id);
  write(STORAGE.tasks, [...others, ...tasks]);
}

function renderTasks() {
  const allTasks = getTasks();
  const query = $("#searchInput").value.trim().toLowerCase();
  let tasks = allTasks.filter((task) => {
    if (activeFilter === "active") return !task.completed;
    if (activeFilter === "completed") return task.completed;
    return true;
  });
  if (query) {
    tasks = tasks.filter((task) =>
      task.title.toLowerCase().includes(query) ||
      (task.description || "").toLowerCase().includes(query)
    );
  }

  $("#allCount").textContent = allTasks.length;
  $("#activeCount").textContent = allTasks.filter((task) => !task.completed).length;
  $("#completedCount").textContent = allTasks.filter((task) => task.completed).length;
  $("#totalStat").textContent = allTasks.length;
  $("#progressStat").textContent = allTasks.filter((task) => !task.completed).length;
  $("#completedStat").textContent = allTasks.filter((task) => task.completed).length;

  const list = $("#taskList");
  if (!tasks.length) {
    const isSearching = Boolean(query);
    list.innerHTML = `
      <div class="empty-state">
        <div>
          <div class="empty-state-icon"><i class="bi ${isSearching ? "bi-search" : "bi-check2-circle"}"></i></div>
          <h3>${isSearching ? "No tasks found" : activeFilter === "completed" ? "No completed tasks" : "You’re all clear"}</h3>
          <p>${isSearching ? "Try a different search term." : "Create a task to start planning your day."}</p>
          ${isSearching ? "" : '<button type="button" id="emptyAddButton">Create a task</button>'}
        </div>
      </div>`;
    $("#emptyAddButton")?.addEventListener("click", openTaskModal);
    return;
  }

  list.innerHTML = tasks.map((task) => `
    <article class="task-item ${task.completed ? "completed" : ""}" data-id="${task.id}">
      <button class="task-check ${task.completed ? "checked" : ""}" type="button" data-action="toggle" aria-label="${task.completed ? "Mark incomplete" : "Mark complete"}">
        <i class="bi bi-check-lg"></i>
      </button>
      <div class="task-content">
        <div class="task-title-row">
          <strong>${escapeHtml(task.title)}</strong>
          <span class="priority ${task.priority}">${task.priority}</span>
        </div>
        ${task.description ? `<span class="task-description">${escapeHtml(task.description)}</span>` : ""}
        ${task.dueDate ? `<div class="task-meta"><i class="bi bi-calendar3"></i><span>${formatDate(task.dueDate, task.dueTime)}</span></div>` : ""}
      </div>
      <div class="task-actions">
        <button class="task-action edit-action" type="button" data-action="edit" aria-label="Edit task"><i class="bi bi-pencil"></i></button>
        <button class="task-action delete" type="button" data-action="delete" aria-label="Delete task"><i class="bi bi-trash3"></i></button>
      </div>
    </article>
  `).join("");
}

function formatDate(dateString, timeString = "") {
  const date = new Date(`${dateString}T${timeString || "00:00"}:00`);
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    ...(timeString ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(date);
}

async function syncTaskNotification(task, action = "upsert") {
  try {
    const response = await fetch(`/api/tasks/reminders${action === "delete" ? `/${encodeURIComponent(task.id)}` : ""}`, {
      method: action === "delete" ? "DELETE" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action === "delete"
        ? { recipient: currentUser.email }
        : { recipient: currentUser.email, task }),
    });
    if (!response.ok) throw new Error("Notification API returned an error");
  } catch (error) {
    console.warn("Task reminder could not be synchronized:", error);
  }
}

async function sendTaskCreatedEmail(task) {
  try {
    const response = await fetch("/api/notifications/task-created", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recipient: currentUser.email, task }),
    });
    if (!response.ok) throw new Error("Email notification failed");
  } catch (error) {
    console.warn("Task creation email could not be sent:", error);
  }
}

$("#taskList").addEventListener("click", (event) => {
  const actionButton = event.target.closest("[data-action]");
  if (!actionButton) return;
  const item = actionButton.closest(".task-item");
  const tasks = getTasks();
  const task = tasks.find((entry) => entry.id === item.dataset.id);
  if (!task) return;

  if (actionButton.dataset.action === "toggle") {
    task.completed = !task.completed;
    saveTasksForUser(tasks);
    syncTaskNotification(task);
    renderTasks();
    showToast(task.completed ? "Task completed" : "Task reopened");
  }
  if (actionButton.dataset.action === "delete") {
    saveTasksForUser(tasks.filter((entry) => entry.id !== task.id));
    syncTaskNotification(task, "delete");
    renderTasks();
    showToast("Task deleted");
  }
  if (actionButton.dataset.action === "edit") openTaskModal(task);
});

function openTaskModal(task = null) {
  $("#taskForm").reset();
  $("#taskId").value = task?.id || "";
  $("#taskModalLabel").textContent = task ? "Edit task" : "Create a new task";
  $("#saveTaskButton").textContent = task ? "Save changes" : "Create task";
  if (task) {
    $("#taskTitle").value = task.title;
    $("#taskDescription").value = task.description || "";
    $("#taskDueDate").value = task.dueDate || "";
    $("#taskDueTime").value = task.dueTime || "";
    $("#taskPriority").value = task.priority || "medium";
  }
  bootstrap.Modal.getOrCreateInstance($("#taskModal")).show();
  setTimeout(() => $("#taskTitle").focus(), 250);
}

$("#addTaskButton").addEventListener("click", () => openTaskModal());

$("#taskForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const title = $("#taskTitle").value.trim();
  if (!title) return;
  const taskId = $("#taskId").value;
  const tasks = getTasks();
  const taskData = {
    id: taskId || createId(),
    userId: currentUser.id,
    title,
    description: $("#taskDescription").value.trim(),
    dueDate: $("#taskDueDate").value,
    dueTime: $("#taskDueTime").value,
    priority: $("#taskPriority").value,
    completed: false,
  };

  if (taskId) {
    const index = tasks.findIndex((task) => task.id === taskId);
    if (index !== -1) taskData.completed = tasks[index].completed;
    tasks[index] = taskData;
    showToast("Task updated");
  } else {
    tasks.unshift(taskData);
    showToast("Task created");
    sendTaskCreatedEmail(taskData);
  }
  saveTasksForUser(tasks);
  syncTaskNotification(taskData);
  bootstrap.Modal.getInstance($("#taskModal")).hide();
  renderTasks();
});

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    activeFilter = button.dataset.filter;
    const titles = { all: "Today’s tasks", active: "In progress", completed: "Completed tasks" };
    $("#taskListTitle").textContent = titles[activeFilter];
    renderTasks();
    $(".sidebar").classList.remove("open");
  });
});

$("#searchInput").addEventListener("input", renderTasks);
$("#menuButton").addEventListener("click", () => $(".sidebar").classList.toggle("open"));
$("#logoutButton").addEventListener("click", () => {
  localStorage.removeItem(STORAGE.session);
  currentUser = null;
  appView.classList.add("d-none");
  authView.classList.remove("d-none");
  setAuthMode("login");
  $(".sidebar").classList.remove("open");
});

$("#themeButton").addEventListener("click", () => {
  document.body.classList.toggle("dark");
  const dark = document.body.classList.contains("dark");
  localStorage.setItem(STORAGE.theme, dark ? "dark" : "light");
  $("#themeButton").innerHTML = `<i class="bi ${dark ? "bi-sun" : "bi-moon"}"></i>`;
});

$("#todayDate").textContent = new Intl.DateTimeFormat("en", {
  weekday: "long",
  month: "long",
  day: "numeric",
}).format(new Date());

const savedTheme = localStorage.getItem(STORAGE.theme);
if (savedTheme === "dark") {
  document.body.classList.add("dark");
  $("#themeButton").innerHTML = '<i class="bi bi-sun"></i>';
}

const sessionId = read(STORAGE.session, null);
const existingUser = read(STORAGE.users, []).find((user) => user.id === sessionId);
if (existingUser) openApp(existingUser);
