function makeId() {
  return Date.now().toString() + Math.random().toString(16).slice(2);
}

function escapeHtml(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

const DEFAULT_DRIVERS = [
  { name: "Ravi", note: "" },
  { name: "Sharan", note: "" },
  { name: "Sandhu", note: "" },
  { name: "Jagdip", note: "" },
  { name: "Bobby", note: "" },
  { name: "Nav", note: "" },
  { name: "Jashan", note: "" },
  { name: "Akash", note: "" },
  { name: "xxx", note: "" },
  { name: "zzz", note: "" },
  { name: "Love", note: "" },
  { name: "Gurdip", note: "" },
  { name: "Gagan", note: "" },
  { name: "Gurmindr", note: "" },
  { name: "Jass", note: "" },
  { name: "Gurjeet", note: "" },
  { name: "Inder", note: "" },
  { name: "Gurprit", note: "" },
  { name: "Arvin", note: "" },
];

/* Master driver list: saved in this browser, separate from the home page board */
const MASTER_KEY = "dispatch_master_drivers";

function uniqueNames(names) {
  const seen = new Set();
  return names.filter(n => {
    const key = String(n).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function loadMasterDrivers() {
  try {
    const saved = JSON.parse(localStorage.getItem(MASTER_KEY));
    if (Array.isArray(saved)) return saved;
  } catch (e) {}
  return uniqueNames(DEFAULT_DRIVERS.map(d => d.name));
}
let masterDrivers = loadMasterDrivers();

function saveMasterDrivers() {
  masterDrivers = uniqueNames(masterDrivers);
  try { localStorage.setItem(MASTER_KEY, JSON.stringify(masterDrivers)); } catch (e) {}
}

let TAB_ID = sessionStorage.getItem("dispatch_tab_id");
if (!TAB_ID) {
  TAB_ID = "tab_" + makeId();
  sessionStorage.setItem("dispatch_tab_id", TAB_ID);
}
const STORE_PREFIX = "dispatch_" + TAB_ID + "_";

function tabGet(key, fallback) {
  try {
    const saved = sessionStorage.getItem(STORE_PREFIX + key);
    return saved ? JSON.parse(saved) : fallback;
  } catch (e) {
    return fallback;
  }
}
function tabSet(key, value) {
  sessionStorage.setItem(STORE_PREFIX + key, JSON.stringify(value));
}
function tabRemove(key) {
  sessionStorage.removeItem(STORE_PREFIX + key);
}

let trips = tabGet("trips", []);
let drivers = tabGet("drivers", DEFAULT_DRIVERS);
let histories = tabGet("history", []);
let undoStack = tabGet("undo", []);
let redoStack = tabGet("redo", []);
let searchQuery = "";

/* ========== FIREBASE CONFIG — paste your values from Firebase Console ========== */
const firebaseConfig = {
  apiKey: "AIzaSyBdQj5Dof5JEjUpfuI4gZHNHyPgB2fJg1k",
  authDomain: "local-a401e.firebaseapp.com",
  databaseURL: "https://local-a401e-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "local-a401e",
  storageBucket: "local-a401e.firebasestorage.app",
  messagingSenderId: "386465431517",
  appId: "1:386465431517:web:04618c61855728d71c0034",
  measurementId: "G-37P63T0TVH"
};
const BOARD_ID = "main";
/* ============================================================================== */

let _cloudReady = false;
let _applyingRemote = false;
let _tripsUnsub = null;
let _driversUnsub = null;
let auth = null;
let db = null;
let tripsCol = null;
let driversCol = null;
/** Snapshot of local board taken right before login listeners start */
let _loginLocalBackup = null;
let _loginMergeHandled = false;

function initFirebase() {
  if (typeof firebase === "undefined") {
    setAuthUi(false, "Firebase SDK missing");
    return;
  }
  if (!firebaseConfig.apiKey || firebaseConfig.apiKey === "YOUR_API_KEY") {
    setAuthUi(false, "Add firebaseConfig in script.js");
    return;
  }
  try {
    firebase.initializeApp(firebaseConfig);
    auth = firebase.auth();
    db = firebase.firestore();
    tripsCol = db.collection("dispatch").doc(BOARD_ID).collection("trips");
    driversCol = db.collection("dispatch").doc(BOARD_ID).collection("drivers");
    auth.onAuthStateChanged(async user => {
      if (user) {
        // Keep a copy of whatever the user built offline before cloud overwrites it
        _loginLocalBackup = {
          trips: JSON.parse(JSON.stringify(trips)),
          drivers: JSON.parse(JSON.stringify(drivers))
        };
        _loginMergeHandled = false;
        _cloudReady = true;
        setAuthUi(true, "Live", user.email || user.uid);
        startRealtimeListeners();
      } else {
        _cloudReady = false;
        _loginLocalBackup = null;
        _loginMergeHandled = false;
        stopRealtimeListeners();
        setAuthUi(false, "Signed out");
      }
    });
  } catch (e) {
    console.error(e);
    setAuthUi(false, "Firebase init error");
  }
}

function setAuthUi(signedIn, statusText, email) {
  const status = document.getElementById("authStatus");
  const userEl = document.getElementById("authUser");
  const form = document.getElementById("authLoginForm");
  const logoutBtn = document.getElementById("authLogoutBtn");
  const uploadBtn = document.getElementById("authUploadBtn");
  const loginBtn = document.getElementById("loginUserBtn");
  if (status) {
    status.textContent = statusText || "";
    status.className = "authStatus " + (signedIn ? "ok" : "err");
  }
  if (userEl) userEl.textContent = email ? email : "";
  if (form) form.style.display = signedIn ? "none" : "flex";
  if (logoutBtn) logoutBtn.style.display = signedIn ? "block" : "none";
  if (uploadBtn) uploadBtn.style.display = signedIn ? "block" : "none";
  if (loginBtn) {
    loginBtn.textContent = signedIn ? (email ? email.split("@")[0] : "Signed in") : "👤";
    loginBtn.classList.toggle("loggedIn", !!signedIn);
    loginBtn.title = signedIn ? (email || "Signed in") : "Sign in to sync board";
  }
  if (signedIn) {
    const menu = document.getElementById("loginUserMenu");
    if (menu) menu.style.display = "none";
  }
}

function handleAuthLogin(e) {
  e.preventDefault();
  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPassword").value;
  if (!auth) return false;
  setAuthUi(false, "Signing in…");
  auth.signInWithEmailAndPassword(email, password)
    .catch(err => {
      alert("Login failed: " + err.message);
      setAuthUi(false, "Sign in failed");
    });
  return false;
}

function logoutFirebase() {
  if (auth) auth.signOut();
}

/** Format the "added" timestamp (epoch ms) as a Pacific-time date only, e.g. "Oct 18" */
function formatAddedAtShort(ms) {
  if (!ms) return "--";
  const d = new Date(ms);
  if (isNaN(d)) return "--";
  return d.toLocaleDateString("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short", day: "numeric"
  });
}
function formatAddedAtFull(ms) {
  if (!ms) return "Added date unknown (trip was created before date tracking)";
  const d = new Date(ms);
  if (isNaN(d)) return "Added date unknown";
  return "Added: " + d.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
    timeZoneName: "short"
  });
}

function tripToFirestore(t) {
  return {
    addedAt: t.addedAt || null,
    raw: t.raw || "",
    pickupTime: t.pickupTime || "ASAP",
    pickupStatus: t.pickupStatus || "UNASSIGNED",
    pickupDriver: t.pickupDriver || "",
    returnDriver: t.returnDriver || "",
    returnTime: t.returnTime || "R/T",
    returnStatus: t.returnStatus || "UNASSIGNED",
    notes: t.notes || "",
    passenger: t.passenger || "",
    service: t.service || "AMB",
    highlight: typeof t.highlight === "boolean" ? t.highlight : null,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  };
}

function firestoreToTrip(id, data) {
  return {
    id,
    addedAt: typeof data.addedAt === "number" ? data.addedAt : null,
    raw: data.raw || "",
    pickupTime: data.pickupTime || "ASAP",
    pickupStatus: data.pickupStatus || "UNASSIGNED",
    pickupDriver: data.pickupDriver || "",
    returnDriver: data.returnDriver || "",
    returnTime: data.returnTime || "R/T",
    returnStatus: data.returnStatus || "UNASSIGNED",
    notes: data.notes || "",
    passenger: data.passenger || "",
    service: data.service || "AMB",
    highlight: typeof data.highlight === "boolean" ? data.highlight : null,
    editing: false
  };
}

function driverToFirestore(d, sortOrder) {
  return {
    name: d.name || "Driver",
    note: d.note || "",
    sortOrder: typeof sortOrder === "number" ? sortOrder : (d.sortOrder || 0)
  };
}

function firestoreToDriver(id, data) {
  return {
    id,
    name: data.name || "Driver",
    note: data.note || "",
    sortOrder: data.sortOrder || 0
  };
}

async function cloudUpsertTrip(t) {
  if (!_cloudReady || _applyingRemote || !tripsCol || !t) return;
  try {
    await tripsCol.doc(t.id).set(tripToFirestore(t), { merge: true });
  } catch (e) {
    console.error("cloudUpsertTrip", e);
  }
}

async function cloudDeleteTrip(id) {
  if (!_cloudReady || _applyingRemote || !tripsCol) return;
  try {
    await tripsCol.doc(id).delete();
  } catch (e) {
    console.error("cloudDeleteTrip", e);
  }
}

async function cloudUpsertDriver(d, sortOrder) {
  if (!_cloudReady || _applyingRemote || !driversCol || !d) return;
  try {
    await driversCol.doc(d.id).set(driverToFirestore(d, sortOrder), { merge: true });
  } catch (e) {
    console.error("cloudUpsertDriver", e);
  }
}

async function cloudDeleteDriver(id) {
  if (!_cloudReady || _applyingRemote || !driversCol) return;
  try {
    await driversCol.doc(id).delete();
  } catch (e) {
    console.error("cloudDeleteDriver", e);
  }
}

async function cloudClearAllTrips() {
  if (!_cloudReady || !tripsCol) return;
  const snap = await tripsCol.get();
  const batch = db.batch();
  snap.docs.forEach(doc => batch.delete(doc.ref));
  await batch.commit();
}

async function cloudReplaceAllDrivers(list) {
  if (!_cloudReady || !driversCol) return;
  const snap = await driversCol.get();
  const batch = db.batch();
  snap.docs.forEach(doc => batch.delete(doc.ref));
  list.forEach((d, i) => {
    batch.set(driversCol.doc(d.id), driverToFirestore(d, i));
  });
  await batch.commit();
}

async function uploadBoardToCloudSilent(tripList, driverList) {
  if (!_cloudReady || !tripsCol || !driversCol) return;
  const batchSize = 400;
  const list = tripList || trips;
  const dList = driverList || drivers;
  for (let i = 0; i < list.length; i += batchSize) {
    const batch = db.batch();
    list.slice(i, i + batchSize).forEach(t => {
      batch.set(tripsCol.doc(t.id), tripToFirestore(t), { merge: true });
    });
    await batch.commit();
  }
  // Replace drivers fully so order matches local
  const snap = await driversCol.get();
  const batch = db.batch();
  snap.docs.forEach(doc => batch.delete(doc.ref));
  dList.forEach((d, i) => {
    batch.set(driversCol.doc(d.id), driverToFirestore(d, i));
  });
  await batch.commit();
}

async function uploadLocalBoardToCloud() {
  if (!_cloudReady) {
    alert("Sign in first");
    return;
  }
  if (!confirm("Upload this browser's current trips and drivers to Firebase?\nThis overwrites matching IDs in the cloud board.")) return;
  try {
    await uploadBoardToCloudSilent(trips, drivers);
    alert("Uploaded " + trips.length + " trips and " + drivers.length + " drivers.");
  } catch (e) {
    console.error(e);
    alert("Upload failed: " + e.message);
  }
}

/**
 * Save a snapshot of a board into the History list without any prompts
 * or file downloads. Used to guarantee that a device's local work is
 * never silently lost when a login merge decision discards it.
 */
function backupLocalBoard(localTrips, localDrivers) {
  histories.unshift({
    id: makeId(),
    savedAt: "Auto-backup (before cloud sign-in) — " + new Date().toLocaleString("en-IN", { hour12: true }),
    trips: JSON.parse(JSON.stringify(localTrips)),
    drivers: JSON.parse(JSON.stringify(localDrivers))
  });
  if (histories.length > MAX_SAVED_HISTORIES) histories.length = MAX_SAVED_HISTORIES;
  saveData();
}

function formatMergeCounts(tripsList, driversList) {
  return `${tripsList.length} trip${tripsList.length === 1 ? "" : "s"}, ${driversList.length} driver${driversList.length === 1 ? "" : "s"}`;
}

/**
 * Shows the loginMergeModal and resolves to true if the user picked
 * "keep local", false if they picked "use cloud". Unlike window.confirm()
 * this doesn't block the page, can't be dismissed accidentally with Esc/
 * Enter, and clearly labels each button instead of relying on OK/Cancel.
 */
function openLoginMergeModal(localTrips, localDrivers, cloudTrips, cloudDrivers) {
  return new Promise(resolve => {
    const modal = document.getElementById("loginMergeModal");
    const body = document.getElementById("loginMergeBody");
    const keepBtn = document.getElementById("loginMergeKeepLocal");
    const cloudBtn = document.getElementById("loginMergeUseCloud");

    body.innerHTML = `
      <p>This device has board data that hasn't been synced yet, and the cloud board already has data too.</p>
      <p><b>This device:</b> ${formatMergeCounts(localTrips, localDrivers)}</p>
      <p><b>Cloud:</b> ${formatMergeCounts(cloudTrips, cloudDrivers)}</p>
      <p>Which one should this device use from now on?</p>
    `;

    function cleanup(result) {
      keepBtn.onclick = null;
      cloudBtn.onclick = null;
      modal.style.display = "none";
      resolve(result);
    }

    keepBtn.onclick = () => cleanup(true);
    cloudBtn.onclick = () => cleanup(false);
    modal.style.display = "flex";
  });
}

/**
 * After login, cloud snapshot would wipe offline work.
 * Decide: keep local (upload) vs use cloud.
 * Returns true if local was kept (caller should skip applying this remote snap).
 */
async function handleLoginLocalVsCloud(cloudTrips, cloudDrivers) {
  if (_loginMergeHandled || !_loginLocalBackup) return false;
  _loginMergeHandled = true;

  const localTrips = _loginLocalBackup.trips || [];
  const localDrivers = _loginLocalBackup.drivers || [];
  const hasLocalTrips = localTrips.length > 0;
  const hasCloudTrips = cloudTrips.length > 0;

  // Nothing local → just use cloud
  if (!hasLocalTrips && localDrivers.length === 0) {
    _loginLocalBackup = null;
    return false;
  }

  // Local work exists, cloud empty → no ambiguity, keep local and push up
  if (hasLocalTrips && !hasCloudTrips) {
    trips = localTrips.map(t => ({ ...t }));
    drivers = localDrivers.map(normalizeDriver);
    saveData();
    render();
    try {
      await uploadBoardToCloudSilent(trips, drivers);
      setAuthUi(true, "Live (local uploaded)", auth && auth.currentUser && (auth.currentUser.email || auth.currentUser.uid));
    } catch (e) {
      console.error(e);
      alert("Kept your local data, but upload failed: " + e.message + "\nUse “Upload local → cloud” when ready.");
    }
    _loginLocalBackup = null;
    return true;
  }

  // Both sides have data → this is a real conflict. Back up this device's
  // board BEFORE asking, so picking "Use cloud" can never lose it.
  if (hasLocalTrips && hasCloudTrips) {
    backupLocalBoard(localTrips, localDrivers);

    const keepLocal = await openLoginMergeModal(localTrips, localDrivers, cloudTrips, cloudDrivers);
    if (keepLocal) {
      trips = localTrips.map(t => ({ ...t }));
      drivers = localDrivers.map(normalizeDriver);
      saveData();
      render();
      try {
        await uploadBoardToCloudSilent(trips, drivers);
        setAuthUi(true, "Live (local uploaded)", auth && auth.currentUser && (auth.currentUser.email || auth.currentUser.uid));
      } catch (e) {
        console.error(e);
        alert("Kept your local data, but upload failed: " + e.message);
      }
      _loginLocalBackup = null;
      return true;
    }
    // User chose cloud — this device's board was already saved to History above.
    alert("This device's board was saved to History before switching to the cloud board.");
  }

  _loginLocalBackup = null;
  return false;
}

function stopRealtimeListeners() {
  if (_tripsUnsub) { _tripsUnsub(); _tripsUnsub = null; }
  if (_driversUnsub) { _driversUnsub(); _driversUnsub = null; }
}

function startRealtimeListeners() {
  stopRealtimeListeners();
  if (!tripsCol || !driversCol) return;

  let pendingTripsSnap = null;
  let pendingDriversSnap = null;
  let tripsReady = false;
  let driversReady = false;

  async function tryResolveLoginMerge() {
    if (_loginMergeHandled || !tripsReady || !driversReady) return;
    const cloudTrips = pendingTripsSnap.docs.map(doc => firestoreToTrip(doc.id, doc.data()));
    const cloudDrivers = pendingDriversSnap.docs.map(doc => firestoreToDriver(doc.id, doc.data()));
    const keptLocal = await handleLoginLocalVsCloud(cloudTrips, cloudDrivers);
    if (keptLocal) {
      // Local already restored + uploaded; later snapshots apply normally
      return;
    }
    // Apply cloud to local
    _applyingRemote = true;
    trips = cloudTrips;
    if (cloudDrivers.length) {
      drivers = cloudDrivers;
    }
    saveData();
    render();
    _applyingRemote = false;
  }

  _tripsUnsub = tripsCol.onSnapshot(snap => {
    if (!_loginMergeHandled && _loginLocalBackup) {
      pendingTripsSnap = snap;
      tripsReady = true;
      tryResolveLoginMerge();
      return;
    }
    const changes = typeof snap.docChanges === "function" ? snap.docChanges() : null;
    const onlyStatusMods = changes && changes.length && changes.every(ch => {
      if (ch.type !== "modified") return false;
      const local = trips.find(x => x.id === ch.doc.id);
      if (!local) return false;
      const next = firestoreToTrip(ch.doc.id, ch.doc.data());
      return local.raw === next.raw
        && local.pickupDriver === next.pickupDriver
        && local.returnDriver === next.returnDriver
        && local.pickupTime === next.pickupTime
        && local.returnTime === next.returnTime
        && local.passenger === next.passenger
        && (local.pickupStatus !== next.pickupStatus || local.returnStatus !== next.returnStatus);
    });
    _applyingRemote = true;
    if (onlyStatusMods) {
      changes.forEach(ch => {
        const next = firestoreToTrip(ch.doc.id, ch.doc.data());
        const local = trips.find(x => x.id === ch.doc.id);
        if (!local) return;
        const oldPickupStatus = local.pickupStatus;
        const oldReturnStatus = local.returnStatus;
        const pickupChanged = local.pickupStatus !== next.pickupStatus;
        const returnChanged = local.returnStatus !== next.returnStatus;
        local.pickupStatus = next.pickupStatus;
        local.returnStatus = next.returnStatus;
        invalidateTripSearch(local);
        if (pickupChanged) patchStatusUI(local, "pickupStatus", oldPickupStatus);
        if (returnChanged) patchStatusUI(local, "returnStatus", oldReturnStatus);
      });
      saveData();
    } else {
      trips = snap.docs.map(doc => firestoreToTrip(doc.id, doc.data()));
      saveData();
      render();
    }
    _applyingRemote = false;
  }, err => {
    console.error("trips listener", err);
    setAuthUi(true, "Trips sync error", auth && auth.currentUser && auth.currentUser.email);
  });

  _driversUnsub = driversCol.orderBy("sortOrder").onSnapshot(snap => {
    if (!_loginMergeHandled && _loginLocalBackup) {
      pendingDriversSnap = snap;
      driversReady = true;
      tryResolveLoginMerge();
      return;
    }
    _applyingRemote = true;
    const list = snap.docs.map(doc => firestoreToDriver(doc.id, doc.data()));
    if (list.length) {
      drivers = list;
    }
    // Empty cloud list: keep whatever is on this device
    saveData();
    render();
    _applyingRemote = false;
  }, err => {
    console.error("drivers listener", err);
  });
}

function normalizeDriver(d) {
  return {
    id: d.id || makeId(),
    name: typeof d === "string" ? d : (d.name || "Driver"),
    note: typeof d === "string" ? "" : (d.note || "")
  };
}

drivers = drivers.map(normalizeDriver);

trips = trips.map(t => ({
  id: t.id || makeId(),
  addedAt: typeof t.addedAt === "number" ? t.addedAt : null,
  raw: t.raw || "",
  pickupTime: normalizeTime(t.pickupTime || "") || "ASAP",
  pickupStatus: t.pickupStatus || "UNASSIGNED",
  pickupDriver: t.pickupDriver ?? t.driver ?? "",
  returnDriver: t.returnDriver || "",
  returnTime: normalizeTime(t.returnTime || "") || "R/T",
  returnStatus: t.returnStatus || "UNASSIGNED",
  notes: t.notes || "",
  passenger: t.passenger || parsePassenger(t.raw || ""),
  service: t.service || detectService(t.raw || ""),
  highlight: typeof t.highlight === "boolean" ? t.highlight : null,
  editing: false
}));

let _persistRaf = 0;
function saveData() {
  if (_persistRaf) return;
  _persistRaf = requestAnimationFrame(() => {
    _persistRaf = 0;
    tabSet("trips", trips);
    tabSet("drivers", drivers);
    tabSet("history", histories);
    tabSet("undo", undoStack.slice(-40));
    tabSet("redo", redoStack.slice(-40));
  });
}

function snapshotState() {
  return {
    trips: JSON.parse(JSON.stringify(trips)),
    drivers: JSON.parse(JSON.stringify(drivers)),
    // PERF FIX: `histories` can hold many full saved boards (unbounded, see
    // saveHistory()). Deep-cloning it on every single status change / driver
    // assignment (pushUndo runs before almost every action) was the main
    // cause of the app slowing down the longer a board had been in use.
    // Saved-history entries are never mutated in place after creation —
    // only added/removed — so a shallow copy of the array is enough to
    // make undo/redo of "Save History" / "Delete History" work correctly,
    // without re-serializing every trip inside every saved snapshot.
    histories: histories.slice(),
    masterDrivers: masterDrivers.slice()
  };
}

function pushUndo() {
  undoStack.push(snapshotState());
  if (undoStack.length > 40) undoStack.shift();
  redoStack = [];
  saveData();
  updateUndoRedoButtons();
}

function restoreState(state) {
  trips = (state.trips || []).map(t => ({ ...t, editing: false }));
  drivers = (state.drivers || DEFAULT_DRIVERS).map(normalizeDriver);
  histories = state.histories || histories;
  if (state.masterDrivers) {
    masterDrivers = state.masterDrivers.slice();
    saveMasterDrivers();
  }
}

/**
 * Keep the ← / → buttons reflecting whether an undo/redo actually exists.
 * Without this, both buttons always looked clickable, so making any new
 * change right after an Undo (which — like any undo/redo system — clears
 * the redo history, since that "future" no longer exists) looked like
 * nothing had happened rather than like the redo option was gone.
 */
function updateUndoRedoButtons() {
  const undoBtn = document.getElementById("undoBtn");
  const redoBtn = document.getElementById("redoBtn");
  if (undoBtn) undoBtn.disabled = undoStack.length === 0;
  if (redoBtn) redoBtn.disabled = redoStack.length === 0;
}

function undoAction() {
  const last = undoStack.pop();
  if (!last) {
    alert("No undo available.");
    return;
  }
  redoStack.push(snapshotState());
  restoreState(last);
  saveData();
  render();
  updateUndoRedoButtons();
}
function redoAction() {
  const next = redoStack.pop();
  if (!next) {
    alert("No redo available.");
    return;
  }
  undoStack.push(snapshotState());
  restoreState(next);
  saveData();
  render();
  updateUndoRedoButtons();
}

function currentLAMinutes() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit"
  }).formatToParts(new Date());
  const h = Number(parts.find(p => p.type === "hour").value);
  const m = Number(parts.find(p => p.type === "minute").value);
  return (h % 24) * 60 + m;
}

function allTripsSortMinutes(t) {
  const val = String(t.pickupTime || "").toUpperCase();
  if (val === "ASAP") return currentLAMinutes();
  return timeToMinutes(t.pickupTime);
}

function tripSearchBlob(t) {
  return [
    t.pickupDriver, t.returnDriver, t.pickupTime, t.returnTime,
    t.pickupStatus, t.returnStatus, t.notes, t.passenger, t.raw, t.service
  ].join(" ").toLowerCase();
}

function tripMatchesSearch(t) {
  const q = searchQuery.trim().toLowerCase();
  if (!q) return true;
  if (t._searchBlob == null) t._searchBlob = tripSearchBlob(t);
  return t._searchBlob.includes(q);
}

function invalidateTripSearch(t) {
  if (t) {
    t._searchBlob = null;
    t._routeCache = null;
  }
}

let _searchRaf = 0;

function setQuickSearch(value) {
  searchQuery = value || "";
  const clearBtn = document.getElementById("quickSearchClear");
  if (clearBtn) clearBtn.style.display = searchQuery ? "flex" : "none";
  if (_searchRaf) cancelAnimationFrame(_searchRaf);
  _searchRaf = requestAnimationFrame(applyLiveSearch);
}

function clearQuickSearch() {
  searchQuery = "";
  const input = document.getElementById("quickSearch");
  if (input) input.value = "";
  const clearBtn = document.getElementById("quickSearchClear");
  if (clearBtn) clearBtn.style.display = "none";
  if (_searchRaf) cancelAnimationFrame(_searchRaf);
  _searchRaf = requestAnimationFrame(applyLiveSearch);
}

function applyLiveSearch() {
  _searchRaf = 0;
  const list = document.getElementById("allTripsList");
  let rows = list ? list.querySelectorAll("tr[data-trip-id]") : [];
  const visibleCount = trips.length;

  if (!list || rows.length !== visibleCount) {
    renderAllTrips();
    renderDrivers();
    return;
  }

  const byId = new Map(trips.map(t => [t.id, t]));
  rows.forEach(tr => {
    const t = byId.get(tr.dataset.tripId);
    tr.style.display = (t && tripMatchesSearch(t)) ? "" : "none";
  });
  renderDrivers();
}

function normalizeTime(t) {
  if (!t) return "";
  const special = String(t).trim().toUpperCase();
  if (["ASAP", "R/T", "RT", "YES", "NO"].includes(special)) {
    if (special === "RT" || special === "YES") return "R/T";
    return special;
  }

  let s = String(t).toLowerCase().replace(/\s+/g, "").trim().replace(".", ":");
  let match = s.match(/^(\d{1,2})(?::?(\d{2}))?(am|pm)$/i);
  if (!match) return t;

  let h = parseInt(match[1], 10);
  let m = match[2] || "00";
  let ap = match[3].toUpperCase();

  if (h > 12 && !s.includes(":")) {
    const digits = s.replace(/am|pm/i, "");
    if (digits.length === 3) {
      h = parseInt(digits.slice(0, 1), 10);
      m = digits.slice(1);
    } else if (digits.length === 4) {
      h = parseInt(digits.slice(0, 2), 10);
      m = digits.slice(2);
    }
  }

  if (h < 1 || h > 12 || parseInt(m, 10) > 59) return t;
  return `${h}:${String(m).padStart(2, "0")} ${ap}`;
}

function timeToMinutes(t) {
  const val = String(t || "").toUpperCase();
  if (!t || ["ASAP", "R/T", "NO"].includes(val)) return 99999;

  let m = String(t).match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return 99999;

  let h = +m[1];
  let min = +m[2];
  let ap = m[3].toUpperCase();
  if (ap === "PM" && h !== 12) h += 12;
  if (ap === "AM" && h === 12) h = 0;
  return h * 60 + min;
}

function minutesToTime(total) {
  let h24 = Math.floor(total / 60) % 24;
  let m = total % 60;
  let ap = h24 >= 12 ? "PM" : "AM";
  let h12 = h24 % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ap}`;
}

/** Driver column only: display time as 8:30a / 11:45p (no edit) */
function formatTimeCompact(t) {
  const n = normalizeTime(t);
  if (!n) return "";
  const up = String(n).toUpperCase();
  if (up === "ASAP" || up === "R/T" || up === "NO") return up;
  const m = String(n).match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return n;
  const ap = m[3].toUpperCase() === "PM" ? "p" : "a";
  return `${parseInt(m[1], 10)}:${m[2]}${ap}`;
}

let _timeOptsPickupBase = null;
let _timeOptsReturnBase = null;

function buildTimeOptionsBase(type) {
  const special = type === "return" ? ["R/T", "NO", "ASAP"] : ["ASAP", "R/T", "NO"];
  let html = special.map(v => `<option value="${v}">${v}</option>`).join("");
  for (let mins = 12 * 60; mins < 36 * 60; mins += 5) {
    const t = minutesToTime(mins % 1440);
    html += `<option value="${t}">${t}</option>`;
  }
  return html;
}

function timeOptions(selected, type = "pickup") {
  selected = normalizeTime(selected) || (type === "return" ? "R/T" : "ASAP");
  if (type === "return") {
    if (!_timeOptsReturnBase) _timeOptsReturnBase = buildTimeOptionsBase("return");
    return _timeOptsReturnBase.replace(`value="${selected}"`, `value="${selected}" selected`);
  }
  if (!_timeOptsPickupBase) _timeOptsPickupBase = buildTimeOptionsBase("pickup");
  return _timeOptsPickupBase.replace(`value="${selected}"`, `value="${selected}" selected`);
}

/** Lightweight time select: only current value until user opens it (big speed win with many trips) */
function timeSelectLazy(selected, type, onchange) {
  const val = normalizeTime(selected) || (type === "return" ? "R/T" : "ASAP");
  return `<select class="timeSelect" data-time-type="${type}" data-filled="0"
    onfocus="fillTimeOptions(this)" onmousedown="fillTimeOptions(this)"
    onchange="${onchange}">
    <option value="${escapeHtml(val)}" selected>${escapeHtml(val)}</option>
  </select>`;
}

function fillTimeOptions(sel) {
  if (!sel || sel.dataset.filled === "1") return;
  const type = sel.dataset.timeType || "pickup";
  const current = sel.value;
  sel.innerHTML = timeOptions(current, type);
  sel.value = current;
  sel.dataset.filled = "1";
}

function detectService(text) {
  let t = String(text || "").toLowerCase();
  if (t.includes("wheelchair") || t.includes("w/c") || /\bwc\b/.test(t)) return "WC";
  if (t.includes("gurney") || /\bgur\b/.test(t)) return "GUR";
  if (t.includes("bariatric") || /\bbar\b/.test(t)) return "BAR";
  return "AMB";
}

function parsePassenger(raw) {
  let text = String(raw || "").replace(/\n/g, " ").replace(/\s+/g, " ").trim();
  let m = text.match(/---\s*[A-Z0-9]+\s*--\s*(.*?)\s*--/i)
    || text.match(/\d{1,2}\/\d{1,2}\/\d{4}\s*-\s*(.*?)\s+(R\/T|WC|W\/C|AMB|GUR|BAR|PU)/i)
    || text.match(/^([A-Za-z,.'\-\s]+?)\s+(BMH|Mercy|TRCB|CCRH|room|Room|at)/i);
  return m ? m[1].trim().toUpperCase() : "";
}

function parseNotes(raw) {
  let t = String(raw || "");
  let m = t.match(/-Notes:\s*(.*?)(?:\s+-Return@|$)/i) || t.match(/\bNotes?:\s*(.*)$/i);
  return m ? m[1].trim() : "";
}

function parseTrip(raw, pickupDriver = "", returnDriver = "", pickupTime = "", returnTime = "") {
  let text = String(raw || "").replace(/\n/g, " ").replace(/\s+/g, " ").trim();

  if (!pickupTime) {
    let m = text.match(/Pickup\s+(\d{1,2}(?::|\.)?\d{0,2}\s*[AP]M)/i)
      || text.match(/\bPU\s*(\d{1,2}(?::|\.)?\d{0,2}\s*(?:am|pm))/i)
      || text.match(/\bat\s*(\d{1,2}(?::|\.)?\d{0,2}\s*(?:am|pm))/i)
      || text.match(/\b(\d{1,2}(?::|\.)\d{2}\s*[AP]M)\b/i);
    pickupTime = m ? normalizeTime(m[1]) : "ASAP";
  }

  if (!returnTime) {
    let m = text.match(/Return@?\s*(\d{1,2}(?::|\.)?\d{0,2}\s*(?:am|pm))/i);
    returnTime = m ? normalizeTime(m[1]) : "R/T";
  }

  return {
    id: makeId(),
    addedAt: Date.now(),
    raw,
    pickupDriver,
    returnDriver,
    pickupTime: normalizeTime(pickupTime) || "ASAP",
    pickupStatus: "UNASSIGNED",
    returnTime: normalizeTime(returnTime) || "R/T",
    returnStatus: "UNASSIGNED",
    notes: parseNotes(raw),
    passenger: parsePassenger(raw),
    service: detectService(" " + text + " "),
    highlight: null,
    editing: false
  };
}


function titleCaseCity(v) {
  return String(v || "")
    .toLowerCase()
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim();
}

function extractCityBeforeStateZip(part) {
  let t = String(part || "").replace(/\s+/g, " ").trim();
  const m = t.match(/(.+?)\s+CA\s+\d{5}(?:-\d{4})?\b/i);
  if (!m) return "";
  const before = m[1].trim();
  const cityList = ["BAKERSFIELD","FRESNO","DELANO","WASCO","SHAFTER","MCFARLAND","TAFT","RIDGECREST","LAKE ISABELLA","CALIFORNIA CITY","PALMDALE","LANCASTER","ARVIN","LAMONT","MADERA","PASADENA","LOS ANGELES","VISALIA","TULARE","PORTERVILLE","MOJAVE","TEHACHAPI","BUTTONWILLOW","KERNVILLE","WOFFORD HEIGHTS"];
  for (const city of cityList) {
    if (new RegExp("\\b" + city.replace(/ /g, "\\s+") + "$", "i").test(before)) return titleCaseCity(city);
  }
  const words = before.split(/\s+/);
  return titleCaseCity(words.slice(-1).join(" "));
}

function getTripCities(raw) {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  const m = text.match(/\bFROM\b\s+(.+?)\s+\bTO\b\s+(.+?)(?:\s+PAX:|\s+BILL TO|\s+-Notes:|\s+-Return@|$)/i);
  let pu = "", du = "";
  if (m) {
    pu = extractCityBeforeStateZip(m[1]);
    du = extractCityBeforeStateZip(m[2]);
  }
  if (!pu) {
    const fm = text.match(/\bFROM\b\s+(.+?)\s+\bTO\b/i);
    pu = extractCityBeforeStateZip(fm ? fm[1] : "");
  }
  if (!du) {
    const tm = text.match(/\bTO\b\s+(.+?)(?:\s+PAX:|\s+BILL TO|\s+-Notes:|\s+-Return@|$)/i);
    du = extractCityBeforeStateZip(tm ? tm[1] : "");
  }
  return { pickupCity: pu, dropCity: du };
}

// Short display names for the City column / driver board (display only;
// highlighting and "local" checks still use the full city names).
const CITY_SHORT_NAMES = {
  "bakersfield": "BK",
  "los angeles": "LA",
  "california city": "CA City"
};
function shortCity(name) {
  const key = String(name || "").trim().toLowerCase();
  return CITY_SHORT_NAMES[key] || name;
}

function detectTripRoute(raw) {
  const { pickupCity, dropCity } = getTripCities(raw);
  if (pickupCity && dropCity) {
    return pickupCity.toLowerCase() === dropCity.toLowerCase()
      ? `${shortCity(pickupCity)} local`
      : `${shortCity(pickupCity)}--${shortCity(dropCity)}`;
  }
  return shortCity(pickupCity || dropCity || "");
}

function detectTripRouteByLeg(raw, leg) {
  const { pickupCity, dropCity } = getTripCities(raw);
  if (pickupCity && dropCity) {
    if (pickupCity.toLowerCase() === dropCity.toLowerCase()) return `${shortCity(pickupCity)} local`;
    return leg === "return"
      ? `${shortCity(dropCity)} --- ${shortCity(pickupCity)}`
      : `${shortCity(pickupCity)} --- ${shortCity(dropCity)}`;
  }
  return shortCity(pickupCity || dropCity || "");
}

function assignTripToDriver(driverName, tripId, leg) {
  const t = trips.find(x => x.id === tripId);
  if (!t) return;
  pushUndo();
  let oldDriver;
  if (leg === "return") {
    oldDriver = t.returnDriver;
    t.returnDriver = driverName;
    if (!t.returnStatus) t.returnStatus = "UNASSIGNED";
  } else {
    oldDriver = t.pickupDriver;
    t.pickupDriver = driverName;
    if (!t.pickupStatus) t.pickupStatus = "UNASSIGNED";
    patchTripPickupDriverSelect(t);
  }
  invalidateTripSearch(t);
  saveData();
  cloudUpsertTrip(t);
  closeModal("assignDriverModal");
  // PERF FIX: patch instead of a full render() of the whole board.
  patchDriverAssignmentUI(oldDriver, driverName);
}

function openAssignTripModal(driverName) {
  let modal = document.getElementById("assignDriverModal");
  
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "assignDriverModal";
    modal.className = "modal";
    document.body.appendChild(modal);
  }

   const allAvailableTrips = sortedTrips(trips.filter(t => tripMatchesSearch(t)), "all");

  // Initial render
  modal.innerHTML = `
    <div class="modalBox bigModal">
      <div class="modalHead">
        <b>Assign trip to ${escapeHtml(driverName)}</b>
        <button class="xBtn" onclick="closeModal('assignDriverModal')">×</button>
      </div>
      
      <div class="modalHint">Click Pick Time or Return Time to assign directly.</div>
      
      <!-- Search Box -->
      <div class="assignTripSearch">
        <input type="text" id="patientSearchInput" 
               placeholder="Search patient by name..." 
               autocomplete="off">
      </div>

      <div class="assignTripList">
        <table class="assignTripTable" id="assignTripTable">
          <colgroup>
            <col style="width: 18%;">
            <col style="width: 18%;">
            <col>
          </colgroup>
          <thead>
            <tr>
              <th>Pick Time</th>
              <th>Return Time</th>
              <th>Patient Name</th>
            </tr>
          </thead>
          <tbody id="assignTripTableBody"></tbody>
        </table>
      </div>
    </div>
  `;

  const searchInput = modal.querySelector("#patientSearchInput");
  const tbody = modal.querySelector("#assignTripTableBody");

  // Function to render filtered trips
  function renderTrips(filterText = "") {
    const filtered = allAvailableTrips.filter(trip => {
      if (!filterText) return true;
      return (trip.passenger || "")
        .toLowerCase()
        .includes(filterText.toLowerCase());
    });

    const rowsHTML = filtered.length 
      ? filtered.map(t => `
          <tr class="assignTripTableRow">
            <td class="assignTripPick" title="Click to assign pickup"
                onclick="assignTripToDriver('${escapeHtml(driverName)}','${t.id}','pickup')">
              ${escapeHtml(t.pickupTime || "ASAP")}
            </td>
            <td class="assignTripReturn" title="Click to assign return"
                onclick="assignTripToDriver('${escapeHtml(driverName)}','${t.id}','return')">
              ${escapeHtml(t.returnTime || "R/T")}
            </td>
            <td class="assignTripPatient">
              <b>${escapeHtml(t.passenger || "No patient name")}</b>
            </td>
          </tr>`).join("")
      : `<tr><td colspan="3" class="emptyText">No matching trips found.</td></tr>`;

    tbody.innerHTML = rowsHTML;
  }

  // Initial render
  renderTrips();

  // Live search
  searchInput.addEventListener("input", () => {
    renderTrips(searchInput.value.trim());
  });

  // Auto-focus the search box
  setTimeout(() => searchInput.focus(), 100);

  modal.style.display = "flex";
}

function tripCityRoute(t, leg) {
  return detectTripRouteByLeg(t && t.raw, leg) || detectTripRoute((t && t.raw) || "") || "";
}

function statusOptionsWithRoute(selected, route) {
  const opts = statusOptions(selected);
  if (!route) return opts;
  return `<optgroup label="${escapeHtml(route)}">${opts}</optgroup>`;
}

function setDriverTripStatus(id, leg, status) {
  const t = trips.find(x => x.id === id);
  if (!t) return;
  const field = leg === "return" ? "returnStatus" : "pickupStatus";
  if (t[field] === status) return;
  pushUndo();
  const oldValue = t[field];
  t[field] = status;
  invalidateTripSearch(t);
  saveData();
  cloudUpsertTrip(t);
  patchStatusUI(t, field, oldValue);
}

function getSavedDriverRowHeight() { return tabGet("driver_row_height", 120); }
function saveDriverRowHeight(h) { tabSet("driver_row_height", Math.round(h)); }

const STATUS_OPTS_LIST = [
  ["ASSIGNED", "Assigned"],
  ["DONE", "Done"],
  ["LOADED", "Loaded"],
  ["CANCELLED", "Cancelled"],
  ["UNASSIGNED", "Unassigned"]
];
let _statusOptsBase = null;
function statusOptions(selected) {
  if (!_statusOptsBase) {
    _statusOptsBase = STATUS_OPTS_LIST.map(o => `<option value="${o[0]}">${o[1]}</option>`).join("");
  }
  if (!selected) return _statusOptsBase;
  return _statusOptsBase.replace(`value="${selected}"`, `value="${selected}" selected`);
}

let _driverOptsBase = null;
let _driverOptsKey = "";
function driverOptions(selected) {
  const key = drivers.map(d => d.name).join("\0");
  if (_driverOptsKey !== key) {
    _driverOptsKey = key;
    let html = `<option value=""></option>`;
    drivers.forEach(d => {
      html += `<option value="${escapeHtml(d.name)}">${escapeHtml(d.name)}</option>`;
    });
    _driverOptsBase = html;
  }
  if (!selected) return _driverOptsBase;
  return _driverOptsBase.replace(
    `value="${escapeHtml(selected)}"`,
    `value="${escapeHtml(selected)}" selected`
  );
}

function statusClass(status) {
  if (status === "UNASSIGNED") return "statusUnassigned";
  if (status === "ASSIGNED") return "statusAssigned";
  if (status === "LOADED") return "statusLoaded";
  if (status === "DONE") return "statusDone";
  if (status === "CANCELLED") return "statusCancelled";
  return "";
}

/** Trips in these statuses drop to the bottom of the "All Added Trips" list. */
function isFinishedStatus(status) {
  return status === "DONE" || status === "CANCELLED";
}

function serviceClass(service) {
  if (service === "WC") return "wc";
  if (service === "GUR") return "gur";
  if (service === "BAR") return "bar";
  return "amb";
}

function sortedTrips(list = trips, mode = "normal") {
  if (mode === "all") {
    // Show active trips (not yet Done/Cancelled) first, sorted by time;
    // Done/Cancelled trips are kept in the same list further down so they
    // can still be reached by scrolling instead of disappearing.
    const active = [];
    const finished = [];
    for (const t of list) {
      (isFinishedStatus(t.pickupStatus) ? finished : active).push(t);
    }
    const byTime = (a, b) => allTripsSortMinutes(a) - allTripsSortMinutes(b);
    active.sort(byTime);
    finished.sort(byTime);
    return active.concat(finished);
  }
  return [...list].sort((a, b) => {
    const av = timeToMinutes(a.pickupTime);
    const bv = timeToMinutes(b.pickupTime);
    return av - bv;
  });
}

function addTripFromModal() {
  const rawEl = document.getElementById("modalTripRaw");
  const raw = rawEl ? rawEl.value.trim() : "";
  if (!raw) return;

  const selectedPickupTime = document.getElementById("modalPickupTime").value;
  const selectedReturnTime = document.getElementById("modalReturnTime").value;

  const trip = parseTrip(
    raw,
    document.getElementById("modalPickupDriver").value,
    document.getElementById("modalReturnDriver").value,
    selectedPickupTime === "ASAP" ? "" : selectedPickupTime,
    selectedReturnTime === "R/T" ? "" : selectedReturnTime
  );

  trip.pickupStatus = document.getElementById("modalPickupStatus").value || "UNASSIGNED";
  trip.returnStatus = document.getElementById("modalReturnStatus").value || "UNASSIGNED";
  trip.notes = document.getElementById("modalNotes").value || trip.notes;
  trip.passenger = document.getElementById("modalPassenger").value || trip.passenger;
  const hl = document.getElementById("modalHighlight").value;
  trip.highlight = hl === "on" ? true : hl === "off" ? false : null;

  pushUndo();
  trips.push(trip);
  saveData();
  cloudUpsertTrip(trip);
  closeModal("addTripModal");
  render();
}

function addTripOnEnter(e) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    addTripFromModal();
  }
}

function closeAddTripByOutside() {
  const rawEl = document.getElementById("modalTripRaw");
  const raw = rawEl ? rawEl.value.trim() : "";
  if (raw) {
    addTripFromModal();
  } else {
    closeModal("addTripModal");
  }
}

function openAddTripModal() {
  document.getElementById("addTripModal").style.display = "flex";
  fillAddTripModal();
  setTimeout(() => {
    const raw = document.getElementById("modalTripRaw");
    if (raw) raw.focus();
  }, 50);
}

function openImportTripModal(){
  document.getElementById("importTripModal").style.display = "flex";
}

function fillAddTripModal() {
  document.getElementById("addTripFields").innerHTML = `
    <div class="addTripGrid">
      <label>Assigned Driver<select id="modalPickupDriver" class="driverSelect">${driverOptions("")}</select></label>
      <label>Pick Time<select id="modalPickupTime" class="timeSelect">${timeOptions("ASAP", "pickup")}</select></label>
      <label>Pick Status<select id="modalPickupStatus" class="statusSelect statusUnassigned" onchange="this.className='statusSelect '+statusClass(this.value)">${statusOptions("UNASSIGNED")}</select></label>
      <label>Return Driver<select id="modalReturnDriver" class="driverSelect">${driverOptions("")}</select></label>
      <label>Return Time<select id="modalReturnTime" class="timeSelect">${timeOptions("R/T", "return")}</select></label>
      <label>Return Status<select id="modalReturnStatus" class="statusSelect statusUnassigned" onchange="this.className='statusSelect '+statusClass(this.value)">${statusOptions("UNASSIGNED")}</select></label>
      <label>Notes<input id="modalNotes" class="smallTextInput" placeholder="Notes"></label>
      <label>Patient Name<input id="modalPassenger" class="smallTextInput" placeholder="Patient name"></label>
      <label>Notes Highlight<select id="modalHighlight" class="driverSelect"><option value="auto">Auto (out of town)</option><option value="on">Highlight</option><option value="off">No highlight</option></select></label>
      <label class="fullAddTrip">Trip Details<textarea id="modalTripRaw" class="tripDetailsInput bigTripBox" placeholder="Paste trip details here, then press Enter" onkeydown="addTripOnEnter(event)"></textarea></label>
    </div>`;
}

function updateTripField(id, field, value, renderNow = true) {
  const t = trips.find(x => x.id === id);
  if (!t) return;
  if (field === "pickupTime" || field === "returnTime") value = normalizeTime(value);
  pushUndo();
  const oldValue = t[field];
  t[field] = value;
  invalidateTripSearch(t);
  saveData();
  cloudUpsertTrip(t);
  if (!renderNow) return;
  if (field === "pickupStatus" || field === "returnStatus") {
    patchStatusUI(t, field, oldValue);
    return;
  }
  render();
}

function updatePickupDriver(id, value) {
  const t = trips.find(x => x.id === id);
  if (!t) return;
  pushUndo();
  const oldDriver = t.pickupDriver;
  t.pickupDriver = value;
  if (!t.pickupStatus) t.pickupStatus = "UNASSIGNED";
  invalidateTripSearch(t);
  saveData();
  cloudUpsertTrip(t);
  // PERF FIX: patch the two affected driver columns + counts instead of a
  // full render() of the whole board.
  patchDriverAssignmentUI(oldDriver, value);
}

function saveEditOnEnter(e, id) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
  }
}

function updateTripRaw(id, value) {
  const t = trips.find(x => x.id === id);
  if (!t) return;
  pushUndo();
  t.raw = value;
  const parsed = parseTrip(value, t.pickupDriver, t.returnDriver, t.pickupTime, t.returnTime);
  t.service = parsed.service;
  t.passenger = t.passenger || parsed.passenger;
  t.notes = t.notes || parsed.notes;
  invalidateTripSearch(t);
  saveData();
  cloudUpsertTrip(t);
  render();
}

function deleteTrip(id) {
  if (!confirm("Delete this trip permanently?")) return;
  pushUndo();
  trips = trips.filter(t => t.id !== id);
  saveData();
  cloudDeleteTrip(id);
  closeTripActionMenus();
  render();
}

/** Current notes-cell highlight state: manual choice wins, otherwise the out-of-town rule. */
function isTripNotesHighlighted(t) {
  if (t.highlight === true) return true;
  if (t.highlight === false) return false;
  const { pickupCity, dropCity } = getTripCities(t.raw || "");
  return [pickupCity, dropCity].some(c => c && c.toLowerCase() !== "bakersfield");
}

function toggleTripHighlight(id) {
  const t = trips.find(x => x.id === id);
  if (!t) return;
  pushUndo();
  t.highlight = !isTripNotesHighlighted(t);
  saveData();
  cloudUpsertTrip(t);
  const tr = document.querySelector(`#allTripsList tr[data-trip-id="${id}"]`);
  if (tr) {
    const td = tr.querySelector('td[data-col="notes"]');
    if (td) td.classList.toggle("outTownNotes", t.highlight);
    const btn = document.getElementById("tripHighlightBtn_" + id);
    if (btn) btn.textContent = t.highlight ? "Unhighlight notes" : "Highlight notes";
  }
  closeTripActionMenus();
}

function closeTripActionMenus() {
  document.querySelectorAll(".tripActionMenu").forEach(m => { m.style.display = "none"; });
  document.querySelectorAll("tr.tripMenuOpen").forEach(tr => tr.classList.remove("tripMenuOpen"));
}

function toggleTripActionMenu(e, id) {
  e.preventDefault();
  e.stopPropagation();
  const menu = document.getElementById("tripActionMenu_" + id);
  if (!menu) return;
  const wasOpen = menu.style.display === "block";
  closeTripActionMenus();
  if (!wasOpen) {
    menu.style.display = "block";
    const tr = menu.closest("tr");
    if (tr) tr.classList.add("tripMenuOpen");
  }
}


const TRIP_COL_DEFAULT = ["driver", "status", "pickup", "name", "notes", "details"];
const TRIP_COL_WIDTH_DEFAULT = { driver: 90, status: 60, pickup: 85, notes: 100, name: 100, details: 720 };

function getTripColOrder() {
  return TRIP_COL_DEFAULT.slice();
}

function getTripColWidthsMap() {
  const raw = tabGet("trip_col_widths", null);
  if (raw && !Array.isArray(raw) && typeof raw === "object") return { ...TRIP_COL_WIDTH_DEFAULT, ...raw };
  const map = { ...TRIP_COL_WIDTH_DEFAULT };
  if (Array.isArray(raw)) {
    const order = getTripColOrder();
    order.forEach((k, i) => { if (raw[i]) map[k] = raw[i]; });
  }
  return map;
}
function saveTripColWidthsFromTable(table) {
  const map = getTripColWidthsMap();
  table.querySelectorAll("colgroup col").forEach(col => {
    const k = col.dataset.col;
    if (!k) return;
    map[k] = Math.round(parseFloat(col.style.width) || col.getBoundingClientRect().width);
  });
  tabSet("trip_col_widths", map);
}

function applyTripColOrderToRow(tr) {
  const order = getTripColOrder();
  order.forEach(k => {
    const td = tr.querySelector(`td[data-col="${k}"]`);
    if (td) tr.appendChild(td);
  });
}

// Fix the table width to the sum of its columns so the browser never
// spreads leftover space across the other columns.
function setTripTableWidth(table) {
  let total = 0;
  table.querySelectorAll("colgroup col").forEach(c => {
    total += parseFloat(c.style.width) || c.getBoundingClientRect().width || 0;
  });
  table.style.minWidth = "0";
  table.style.width = Math.max(1, Math.round(total)) + "px";
}

function applyTripColumnLayout() {
  const table = document.getElementById("tripTable");
  if (!table) return;
  const order = getTripColOrder();
  const widths = getTripColWidthsMap();
  const headRow = table.querySelector("thead tr");
  const colgroup = table.querySelector("colgroup");
  if (headRow) {
    order.forEach(k => {
      const th = headRow.querySelector(`th[data-col="${k}"]`);
      if (th) headRow.appendChild(th);
    });
  }
  if (colgroup) {
    order.forEach(k => {
      let col = colgroup.querySelector(`col[data-col="${k}"]`);
      if (!col) {
        col = document.createElement("col");
        col.dataset.col = k;
      }
      col.style.width = (widths[k] || TRIP_COL_WIDTH_DEFAULT[k] || 100) + "px";
      colgroup.appendChild(col);
    });
  }
  table.querySelectorAll("tbody tr").forEach(applyTripColOrderToRow);
  setTripTableWidth(table);
}

function displayedDrivers() {
  return drivers.slice();
}
function getDriverWidthMap() {
  const raw = tabGet("driver_col_widths", {});
  if (raw && !Array.isArray(raw) && typeof raw === "object") return { ...raw };
  const map = {};
  if (Array.isArray(raw)) {
    displayedDrivers().forEach((d, i) => { if (raw[i]) map[d.id] = raw[i]; });
  }
  return map;
}

function setupPointerResize(handle, onMovePx, onEnd) {
  handle.addEventListener("pointerdown", e => {
    if (e.button && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    try { handle.setPointerCapture(e.pointerId); } catch (err) {}
    document.body.classList.add("resizingCol");
    function move(ev) { onMovePx(ev.clientX - startX, ev.clientY - startY); }
    function up() {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      document.body.classList.remove("resizingCol");
      document.body.classList.remove("resizingRow");
      onEnd();
    }
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
}

function createAllTripRow(trip) {
  const tr = document.createElement("tr");
  tr.className = serviceClass(trip.service);
  tr.dataset.tripId = trip.id;

  const service = trip.service || detectService(trip.raw || "");
  if (trip._routeCache == null) trip._routeCache = detectTripRoute(trip.raw || "") || "Local";
  const displayNotes = `${service} :  ${trip._routeCache}`;
// Highlight trips that involve any city other than Bakersfield.
// Bakersfield-to-Bakersfield (local) trips are not highlighted.
const { pickupCity, dropCity } = getTripCities(trip.raw || "");
const isOutOfTown = [pickupCity, dropCity].some(c => c && c.toLowerCase() !== "bakersfield");
// trip.highlight: true = forced on, false = forced off, null = automatic (city rule above)
const isHighlighted = trip.highlight === true || (trip.highlight !== false && isOutOfTown);

  tr.innerHTML = `
    <td data-col="driver"><div class="driverAssignCell compactDriverAssign">
      <select class="driverSelect" title="Pickup Driver" onchange="updatePickupDriver('${trip.id}',this.value)">${driverOptions(trip.pickupDriver)}</select>
    </div></td>
    <td data-col="status"><select class="statusSelect ${statusClass(trip.pickupStatus)}" title="Pick status" onchange="this.className='statusSelect '+statusClass(this.value);updateTripField('${trip.id}','pickupStatus',this.value)">${statusOptions(trip.pickupStatus)}</select></td>
    <td data-col="pickup">${timeSelectLazy(trip.pickupTime, "pickup", `updateTripField('${trip.id}','pickupTime',this.value)`)}</td>
    <td data-col="notes"${isHighlighted ? ' class="outTownNotes"' : ""}><textarea class="notesTextArea" rows="1" placeholder="${escapeHtml(displayNotes)}" title="${escapeHtml(trip.notes || displayNotes)}" onchange="updateTripField('${trip.id}','notes',this.value)">${escapeHtml(trip.notes || "")}</textarea></td>
    <td data-col="name"><textarea class="patientInput patientTextArea" rows="1" onchange="updateTripField('${trip.id}','passenger',this.value)">${escapeHtml(trip.passenger)}</textarea></td>
    <td data-col="details"><div class="tripDetailCell">
      <textarea class="tripDetailsInput editableTripDetails" rows="2" onchange="updateTripRaw('${trip.id}',this.value)">${escapeHtml(trip.raw)}</textarea>
      <span class="tripAddedAt" title="${escapeHtml(formatAddedAtFull(trip.addedAt))}">${escapeHtml(formatAddedAtShort(trip.addedAt))}</span>
      <div class="tripActionWrap">
        <button type="button" class="tripActionBtn" title="Trip actions" onclick="toggleTripActionMenu(event,'${trip.id}')">▾</button>
        <div id="tripActionMenu_${trip.id}" class="tripActionMenu">
          <button type="button" id="tripHighlightBtn_${trip.id}" class="tripActionHighlight" onclick="toggleTripHighlight('${trip.id}')">${isHighlighted ? "Unhighlight notes" : "Highlight notes"}</button>
          <button type="button" class="tripActionDelete" onclick="deleteTrip('${trip.id}')">Delete trip</button>
        </div>
      </div>
    </div></td>`;

  applyTripColOrderToRow(tr);
  return tr;
}

function driverStatusRank(status) {
  if (status === "NOLOAD" || status === "CANCELLED" || status === "NORETURN") return 1;
  if (status === "DONE") return 2;
  if (status === "LOADED") return 3;
  if (status === "ASSIGNED") return 4;
  return 5;
}

/** Build driver → assigned legs once per render (avoids O(drivers × trips) scans) */
function buildDriverTripIndex() {
  const map = new Map();
  for (const d of drivers) map.set(d.name, []);
  for (const t of trips) {
    if (!tripMatchesSearch(t)) continue;
    if (t.pickupDriver && map.has(t.pickupDriver)) {
      map.get(t.pickupDriver).push({ trip: t, kind: "pickup", time: t.pickupTime, status: t.pickupStatus });
    }
    if (t.returnDriver && map.has(t.returnDriver)) {
      map.get(t.returnDriver).push({ trip: t, kind: "return", time: t.returnTime, status: t.returnStatus });
    }
  }
  for (const rows of map.values()) {
    rows.sort((a, b) => {
      const statusDiff = driverStatusRank(a.status) - driverStatusRank(b.status);
      if (statusDiff) return statusDiff;
      return timeToMinutes(a.time) - timeToMinutes(b.time);
    });
  }
  return map;
}

function driverColumnInner(driverName, tripIndex) {
  const rows = driverAssignedTrips(driverName, tripIndex).map(r => {
    const route = tripCityRoute(r.trip, r.kind);
    return `
      <div class="driverTripRow ${statusClass(r.status)}">
        <span class="driverTimeDisplay">${escapeHtml(formatTimeCompact(r.time))}</span>
        <div class="driverNameStatusWrap" title="${escapeHtml(route || "Click to change status")}">
          <span class="driverPatientName">${escapeHtml(r.trip.passenger || "No name")}</span>
          <select class="driverStatusNative" aria-label="Trip status"
            onchange="setDriverTripStatus('${r.trip.id}','${r.kind}',this.value)">
            ${statusOptionsWithRoute(r.status, route)}
          </select>
        </div>
      </div>`;
  }).join("");
  return `<div class="driverTrips">${rows || `<span class="emptyDriver">No trips</span>`}</div>`;
}

function refreshDriverColumn(driverName) {
  if (!driverName) return;
  let td = null;
  document.querySelectorAll("#driverTable tbody td").forEach(cell => {
    if (cell.dataset.driverName === driverName) td = cell;
  });
  if (!td) return;
  const keepScroll = td.querySelector(".driverTrips");
  const scrollTop = keepScroll ? keepScroll.scrollTop : 0;
  td.innerHTML = driverColumnInner(driverName);
  const box = td.querySelector(".driverTrips");
  if (box) box.scrollTop = scrollTop;
}

function patchTripStatusRow(trip) {
  if (!trip) return;
  const tr = document.querySelector(`#allTripsList tr[data-trip-id="${trip.id}"]`);
  if (!tr) return;
  const statusSel = tr.querySelector(".statusSelect");
  if (statusSel) {
    statusSel.value = trip.pickupStatus || "UNASSIGNED";
    statusSel.className = "statusSelect " + statusClass(trip.pickupStatus);
  }
}

function updateSummaryCountsOnly() {
  let total = 0, unassigned = 0, done = 0, cancelled = 0, hidden = 0;
  for (const t of trips) {
    if (t.hidden) { hidden++; continue; }
    total++;
    if (!t.pickupDriver && !t.returnDriver) unassigned++;
    if (t.pickupStatus === "DONE" || t.returnStatus === "DONE") done++;
    if (t.pickupStatus === "CANCELLED" || t.returnStatus === "CANCELLED") cancelled++;
  }
  const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setTxt("totalTrips", total);
  setTxt("doneCount", done);
  setTxt("cancelledCount", cancelled);
}

function patchStatusUI(t, field, oldValue) {
  // If the pickup status just crossed the active/finished (Done/Cancelled)
  // boundary, the row needs to move to the other part of the list — patch
  // the table order via a lightweight rebuild of just this table.
  // Otherwise a simple in-place patch is enough (no reordering needed).
  if (field === "pickupStatus" && isFinishedStatus(oldValue) !== isFinishedStatus(t.pickupStatus)) {
    renderAllTrips();
  } else {
    patchTripStatusRow(t);
  }
  const driverName = field === "returnStatus" ? t.returnDriver : t.pickupDriver;
  refreshDriverColumn(driverName);
  updateSummaryCountsOnly();
}

/**
 * PERF FIX: assigning a driver used to call full render(), which wipes and
 * rebuilds the whole trips table AND every driver's column from scratch.
 * Assigning a driver only ever affects (at most) two driver columns plus
 * the summary counts, so patch just those instead — same approach the
 * existing patchStatusUI() already used for status changes.
 */
function patchDriverAssignmentUI(oldDriver, newDriver) {
  if (oldDriver) refreshDriverColumn(oldDriver);
  if (newDriver && newDriver !== oldDriver) refreshDriverColumn(newDriver);
  updateSummaryCountsOnly();
}

function patchTripPickupDriverSelect(t) {
  const tr = document.querySelector(`#allTripsList tr[data-trip-id="${t.id}"]`);
  if (!tr) return;
  const sel = tr.querySelector(".driverSelect");
  if (sel) sel.value = t.pickupDriver || "";
}

function driverAssignedTrips(driverName, index) {
  if (index) return index.get(driverName) || [];
  const rows = [];
  for (const t of trips) {
    if (!tripMatchesSearch(t)) continue;
    if (t.pickupDriver === driverName) rows.push({ trip: t, kind: "pickup", time: t.pickupTime, status: t.pickupStatus });
    if (t.returnDriver === driverName) rows.push({ trip: t, kind: "return", time: t.returnTime, status: t.returnStatus });
  }
  return rows.sort((a, b) => {
    const statusDiff = driverStatusRank(a.status) - driverStatusRank(b.status);
    if (statusDiff) return statusDiff;
    return timeToMinutes(a.time) - timeToMinutes(b.time);
  });
}

function createDriverTable() {
  const wrap = document.createElement("div");
  wrap.className = "driverTableWrap";
  const table = document.createElement("table");
  table.className = "driverTable";
  table.id = "driverTable";

  const viewDrivers = displayedDrivers();
  const widthMap = getDriverWidthMap();
  const colgroup = document.createElement("colgroup");
  viewDrivers.forEach((d) => {
    const col = document.createElement("col");
    col.dataset.driverId = d.id;
    col.style.width = (widthMap[d.id] || 150) + "px";
    colgroup.appendChild(col);
  });

  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  viewDrivers.forEach((driver) => {
    const th = document.createElement("th");
    th.dataset.driverName = driver.name;
    th.dataset.driverId = driver.id;
    th.innerHTML = `
      <div class="driverHeaderCell">
        <button type="button" class="driverNameBtn" title="Click to assign trips">${escapeHtml(driver.name)}</button>
        <textarea class="driverNoteInput popupInput" placeholder="notes"
          oninput="updateDriverNote('${driver.id}',this.value)">${escapeHtml(driver.note || "")}</textarea>
      </div>`;
    const nameBtn = th.querySelector(".driverNameBtn");
    if (nameBtn) nameBtn.addEventListener("click", () => openAssignTripModal(driver.name));
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);

  const tbody = document.createElement("tbody");
  const row = document.createElement("tr");
  const savedH = getSavedDriverRowHeight();
  row.style.height = savedH + "px";
  const tripIndex = buildDriverTripIndex();
  viewDrivers.forEach(driver => {
    const td = document.createElement("td");
    td.dataset.driverName = driver.name;
    td.style.height = savedH + "px";
    td.innerHTML = driverColumnInner(driver.name, tripIndex);
    row.appendChild(td);
  });
  tbody.appendChild(row);

  table.appendChild(colgroup);
  table.appendChild(thead);
  table.appendChild(tbody);
  wrap.appendChild(table);
  const rowHandle = document.createElement("span");
  rowHandle.className = "driverRowResizer";
  wrap.appendChild(rowHandle);
  setupDriverRowResizer(wrap, rowHandle);
  return wrap;
}
function getSavedDriverColWidth(i) {
  const widths = tabGet("driver_col_widths", []);
  return widths[i] ? widths[i] + "px" : "";
}
function setDriverTablePixelWidth(table, cols) {
  const total = [...cols].reduce((sum, col) => {
    const w = parseFloat(col.style.width) || col.getBoundingClientRect().width || 210;
    return sum + w;
  }, 0);
  table.style.width = Math.max(1, Math.round(total)) + "px";
}
function setupResizableDriverTable() {
  const table = document.getElementById("driverTable");
  if (!table) return;
  const ths = table.querySelectorAll("thead th");
  const cols = table.querySelectorAll("colgroup col");
  setDriverTablePixelWidth(table, cols);
  ths.forEach((th, i) => {
    if (!th.querySelector(".driverColResizer")) {
      const handle = document.createElement("span");
      handle.className = "driverColResizer";
      handle.title = "Drag edge to resize";
      th.appendChild(handle);
      const startW = () => cols[i].getBoundingClientRect().width;
      let base = 0;
      setupPointerResize(handle, (dx) => {
        if (!base) base = startW();
        const width = Math.max(48, base + dx);
        cols[i].style.width = width + "px";
        setDriverTablePixelWidth(table, cols);
      }, () => {
        base = 0;
        const map = getDriverWidthMap();
        cols.forEach(c => {
          if (c.dataset.driverId) {
            map[c.dataset.driverId] = Math.round(parseFloat(c.style.width) || c.getBoundingClientRect().width);
          }
        });
        tabSet("driver_col_widths", map);
        setDriverTablePixelWidth(table, cols);
      });
    }
  });
}

function setupDriverRowResizer(wrap, handle) {
  document.body.classList.remove("resizingRow");
  let base = 0;
  setupPointerResize(handle, (dx, dy) => {
    document.body.classList.add("resizingRow");
    document.body.classList.remove("resizingCol");
    if (!base) {
      const row = wrap.querySelector("tbody tr");
      base = row ? row.getBoundingClientRect().height : getSavedDriverRowHeight();
    }
    const h = Math.max(20, base + dy);
    wrap.querySelectorAll("tbody tr, tbody td, .driverTrips").forEach(el => { el.style.height = h + "px"; el.style.maxHeight = h + "px"; });
  }, () => {
    const row = wrap.querySelector("tbody tr");
    saveDriverRowHeight(row ? row.getBoundingClientRect().height : base);
    base = 0;
    document.body.classList.remove("resizingRow");
  });
}

function renderAllTrips() {
  hideTripDetailPopup();
  const list = document.getElementById("allTripsList");
  const frag = document.createDocumentFragment();
  const q = searchQuery.trim();
  sortedTrips(trips, "all").forEach(t => {
    const tr = createAllTripRow(t);
    if (q && !tripMatchesSearch(t)) tr.style.display = "none";
    frag.appendChild(tr);
  });
  list.innerHTML = "";
  list.appendChild(frag);
  setupResizableTable();
}


function scrollDriverTripsToBottom() {
  document.querySelectorAll(".driverTrips").forEach(box => {
    box.scrollTop = box.scrollHeight;
  });
}
/* ---- Drivers board: no scrollbar, left/right arrow buttons instead ---- */
let _driverScrollInit = false;
let _driverTableObserver = null;

function scrollDriversBoard(dir) {
  const board = document.getElementById("driversBoard");
  if (!board) return;
  board.scrollBy({ left: dir * Math.max(120, board.clientWidth * 0.8), behavior: "smooth" });
}

// Arrows show only when the driver columns are wider than the screen,
// and each arrow only when there is more to scroll in that direction.
function updateDriverScrollButtons() {
  const board = document.getElementById("driversBoard");
  const left = document.getElementById("driverScrollLeft");
  const right = document.getElementById("driverScrollRight");
  if (!board || !left || !right) return;
  const max = board.scrollWidth - board.clientWidth;
  left.hidden = !(max > 1 && board.scrollLeft > 1);
  right.hidden = !(max > 1 && board.scrollLeft < max - 1);
}

function initDriverScrollButtons() {
  if (_driverScrollInit) return;
  const board = document.getElementById("driversBoard");
  if (!board) return;
  _driverScrollInit = true;
  board.addEventListener("scroll", updateDriverScrollButtons, { passive: true });
  window.addEventListener("resize", updateDriverScrollButtons);
  if (window.ResizeObserver) {
    _driverTableObserver = new ResizeObserver(updateDriverScrollButtons);
    _driverTableObserver.observe(board);
  }
}

function renderDrivers() {
  const board = document.getElementById("driversBoard");
  initDriverScrollButtons();
  const prevScrollLeft = board.scrollLeft;
  board.innerHTML = "";
  if (!drivers.length) {
    board.innerHTML = `<div class="emptyText">No drivers added.</div>`;
    updateDriverScrollButtons();
    return;
  }
  const table = createDriverTable();
  board.appendChild(table);
  setupResizableDriverTable();
  scrollDriverTripsToBottom();
  board.scrollLeft = prevScrollLeft;
  // Column resizing changes the table width without changing the board's size.
  if (_driverTableObserver) {
    _driverTableObserver.disconnect();
    _driverTableObserver.observe(board);
    _driverTableObserver.observe(table.querySelector("table") || table);
  }
  updateDriverScrollButtons();
}

let _renderRaf = 0;
function render() {
  if (_renderRaf) cancelAnimationFrame(_renderRaf);
  _renderRaf = requestAnimationFrame(() => {
    _renderRaf = 0;
    let total = 0, unassigned = 0, done = 0, cancelled = 0;
    for (const t of trips) {
      total++;
      if (!t.pickupDriver && !t.returnDriver) unassigned++;
      if (t.pickupStatus === "DONE" || t.returnStatus === "DONE") done++;
      if (t.pickupStatus === "CANCELLED" || t.returnStatus === "CANCELLED") cancelled++;
    }
    document.getElementById("totalTrips").textContent = total;
    document.getElementById("doneCount").textContent = done;
    document.getElementById("cancelledCount").textContent = cancelled;
    renderDrivers();
    renderAllTrips();
  });
}

/* Excel-like table column resizing */
function applySavedTripColWidths() {
  applyTripColumnLayout();
}
function setupResizableTable() {
  const table = document.getElementById("tripTable");
  if (!table) return;
  applyTripColumnLayout();
  const ths = table.querySelectorAll("thead th");
  const cols = table.querySelectorAll("colgroup col");
  ths.forEach((th, i) => {
    if (!th.querySelector(".colResizer")) {
      const handle = document.createElement("span");
      handle.className = "colResizer";
      handle.title = "Drag edge to resize";
      th.appendChild(handle);
      // Resizing a column only trades width with the LAST column, so every
      // other column keeps its width. Resizing the last column changes the
      // table's total width instead.
      let base = null;
      setupPointerResize(handle, (dx) => {
        const colEls = [...table.querySelectorAll("colgroup col")];
        const col = table.querySelector(`colgroup col[data-col="${th.dataset.col}"]`) || cols[i];
        const last = colEls[colEls.length - 1];
        if (!col || !last) return;
        if (!base) base = { w: col.getBoundingClientRect().width, lastW: last.getBoundingClientRect().width };
        if (col === last) {
          col.style.width = Math.max(40, base.w + dx) + "px";
        } else {
          let delta = Math.max(40, base.w + dx) - base.w;
          if (base.lastW - delta < 40) delta = base.lastW - 40;   // last column keeps a minimum width
          col.style.width = (base.w + delta) + "px";
          last.style.width = (base.lastW - delta) + "px";
        }
        setTripTableWidth(table);
      }, () => {
        base = null;
        saveTripColWidthsFromTable(table);
        setTripTableWidth(table);
      });
    }
  });
}

/* Top menus */
function toggleMenu(id) {
  document.querySelectorAll(".dropMenu").forEach(m => {
    if (m.id !== id) m.style.display = "none";
  });
  const el = document.getElementById(id);
  el.style.display = el.style.display === "block" ? "none" : "block";
}
document.addEventListener("click", e => {
  if (!e.target.closest(".menuWrap")) document.querySelectorAll(".dropMenu").forEach(m => m.style.display = "none");
  if (!e.target.closest(".tripActionWrap")) closeTripActionMenus();
});

document.addEventListener("mousedown", e => {
  if (e.target.id === "addTripModal") closeAddTripByOutside();
  if (e.target.id === "driversModal") closeModal("driversModal");
  if (e.target.id === "historyModal") closeModal("historyModal");
  if (e.target.id === "importTripModal") closeModal("importTripModal");
  if (e.target.id === "assignDriverModal") closeModal("assignDriverModal");
  if (e.target.id === "driverStatusModal") closeModal("driverStatusModal");
});

/* ===== Keyboard shortcuts =====
   "/" or Ctrl/Cmd+K -> focus the quick search box
   "n"               -> open Add Trip
   "Esc"             -> close whichever modal is open
   Letter shortcuts only fire when you're not already typing in a field
   and no modal is open, so they never interfere with normal typing. */
function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function isAnyModalOpen() {
  return [...document.querySelectorAll(".modal")].some(m => m.style.display === "flex");
}

function closeAnyOpenModal() {
  const addTripModal = document.getElementById("addTripModal");
  if (addTripModal && addTripModal.style.display === "flex") {
    closeAddTripByOutside(); // keeps existing "save if not empty" behavior
    return true;
  }
  const ids = ["driversModal", "historyModal", "importTripModal", "assignDriverModal", "driverStatusModal"];
  for (const id of ids) {
    const modal = document.getElementById(id);
    if (modal && modal.style.display === "flex") {
      closeModal(id);
      return true;
    }
  }
  return false;
}

function focusQuickSearch() {
  const input = document.getElementById("quickSearch");
  if (!input) return;
  input.focus();
  input.select();
}

document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if (closeAnyOpenModal()) e.preventDefault();
    return;
  }

  // Ctrl/Cmd+K jumps to search from anywhere, even while typing elsewhere
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    focusQuickSearch();
    return;
  }

  if (isTypingTarget(e.target) || isAnyModalOpen()) return;

  if (e.key === "/") {
    e.preventDefault(); // stop Firefox's built-in quick-find from also opening
    focusQuickSearch();
    return;
  }

  if (e.key.toLowerCase() === "n") {
    e.preventDefault();
    openAddTripModal();
    return;
  }
});

/* Edit menu */
function clearAllTripsData() {
  if (!confirm("Clear all added trips? Drivers will stay.")) return;
  pushUndo();
  trips = [];
  saveData();
  cloudClearAllTrips();
  render();
  document.querySelectorAll(".dropMenu").forEach(m => m.style.display = "none");
}

function clearAllDriversData() {
  if (!confirm("Clear all drivers? Assigned driver names on trips will become blank.")) return;
  pushUndo();
  trips.forEach(t => {
    t.pickupDriver = "";
    t.returnDriver = "";
    cloudUpsertTrip(t);
  });
  drivers = [];
  saveData();
  cloudReplaceAllDrivers([]);
  render();
  document.querySelectorAll(".dropMenu").forEach(m => m.style.display = "none");
}

function clearAllData() {
  if (!confirm("Clear all data and reset this tab to a fresh home page?")) return;
  trips = [];
  drivers = DEFAULT_DRIVERS.map(normalizeDriver);
  histories = [];
  undoStack = [];
  redoStack = [];
  ["trips", "drivers", "history", "undo", "redo", "trip_col_widths", "driver_col_widths", "driver_row_height", "trip_col_order", "driver_col_order"].forEach(tabRemove);
  saveData();
  render();
}
/* Drivers modal */
function openDriversModal() {
  renderDriversManager();
  document.getElementById("driversModal").style.display = "flex";
}
function closeModal(id) {
  document.getElementById(id).style.display = "none";
}
function nextDriverName() {
  let n = 1;
  const names = new Set(drivers.map(d => d.name).concat(masterDrivers).map(x => x.toLowerCase()));
  while (names.has(`driver ${n}`)) n++;
  return `Driver ${n}`;
}
function sameName(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}
/** Add one driver to the home page (end of the list) */
function addDriverToHome(name) {
  if (drivers.some(d => sameName(d.name, name))) return;
  pushUndo();
  const d = { id: makeId(), name, note: "" };
  drivers.push(d);
  saveData();
  cloudUpsertDriver(d, drivers.length - 1);
  renderDriversManager();
  render();
}
/** Take one driver off the home page; the name stays in the master list */
function removeDriverFromHome(id, ask = true) {
  const d = drivers.find(x => x.id === id);
  if (!d) return;
  const stillThere = drivers.some(x => x.id !== id && x.name === d.name);
  const used = !stillThere && trips.some(t => t.pickupDriver === d.name || t.returnDriver === d.name);
  if (ask && used && !confirm(`Remove ${d.name} from home page? Assigned trips will become blank.`)) return;
  pushUndo();
  if (!stillThere) {
    trips.forEach(t => {
      let changed = false;
      if (t.pickupDriver === d.name) { t.pickupDriver = ""; changed = true; }
      if (t.returnDriver === d.name) { t.returnDriver = ""; changed = true; }
      if (changed) { invalidateTripSearch(t); cloudUpsertTrip(t); }
    });
  }
  drivers = drivers.filter(x => x.id !== id);
  saveData();
  cloudDeleteDriver(id);
  renderDriversManager();
  render();
}
/** Delete a name from the master list and from the home page */
function deleteMasterDriver(name) {
  if (!confirm(`Delete ${name} from the master list? Assigned trips will become blank.`)) return;
  pushUndo();
  masterDrivers = masterDrivers.filter(n => !sameName(n, name));
  saveMasterDrivers();
  trips.forEach(t => {
    let changed = false;
    if (t.pickupDriver && sameName(t.pickupDriver, name)) { t.pickupDriver = ""; changed = true; }
    if (t.returnDriver && sameName(t.returnDriver, name)) { t.returnDriver = ""; changed = true; }
    if (changed) { invalidateTripSearch(t); cloudUpsertTrip(t); }
  });
  drivers.filter(d => sameName(d.name, name)).forEach(d => cloudDeleteDriver(d.id));
  drivers = drivers.filter(d => !sameName(d.name, name));
  saveData();
  renderDriversManager();
  render();
}
function addDriverFromModal() {
  const input = document.getElementById("newDriverName");
  const name = input.value.trim() || nextDriverName();
  input.value = "";
  if (drivers.some(d => sameName(d.name, name))) {
    alert(name + " is already on the home page.");
    return;
  }
  const known = masterDrivers.find(n => sameName(n, name));
  if (!known) {
    masterDrivers.push(name);
    saveMasterDrivers();
  }
  addDriverToHome(known || name);
}
function renameDriver(old) {
  const name = (prompt("New driver name?", old) || "").trim();
  if (!name || name === old) return;
  const taken = masterDrivers.concat(drivers.map(d => d.name))
    .some(n => sameName(n, name) && !sameName(n, old));
  if (taken) {
    alert(name + " already exists.");
    return;
  }
  pushUndo();
  masterDrivers = masterDrivers.map(n => sameName(n, old) ? name : n);
  saveMasterDrivers();
  trips.forEach(t => {
    let changed = false;
    if (t.pickupDriver === old) { t.pickupDriver = name; changed = true; }
    if (t.returnDriver === old) { t.returnDriver = name; changed = true; }
    if (changed) { invalidateTripSearch(t); cloudUpsertTrip(t); }
  });
  drivers.forEach((d, i) => {
    if (d.name === old) { d.name = name; cloudUpsertDriver(d, i); }
  });
  saveData();
  renderDriversManager();
  render();
}
function clearAllDrivers() {
  if (!confirm("Clear all drivers? Trips will stay, driver names will become blank.")) return;
  pushUndo();
  trips.forEach(t => {
    t.pickupDriver = "";
    t.returnDriver = "";
    cloudUpsertTrip(t);
  });
  drivers = [];
  saveData();
  cloudReplaceAllDrivers([]);
  renderDriversManager();
  render();
}
function moveDriver(id, dir) {
  const i = drivers.findIndex(d => d.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= drivers.length) return;
  pushUndo();
  [drivers[i], drivers[j]] = [drivers[j], drivers[i]];
  saveData();
  cloudReplaceAllDrivers(drivers);
  renderDriversManager();
  render();
}
function updateDriverNote(id, value) {
  const d = drivers.find(x => x.id === id);
  if (d) {
    d.note = value;
    saveData();
    cloudUpsertDriver(d, drivers.findIndex(x => x.id === id));
  }
}
function renderDriversManager() {
  const box = document.getElementById("driversManager");
  // Any driver on the home page is also kept in the master list
  drivers.forEach(d => {
    if (!masterDrivers.some(n => sameName(n, d.name))) masterDrivers.push(d.name);
  });
  saveMasterDrivers();

  // Names are passed to the buttons by list position, so apostrophes are safe
  const onHome = drivers.map((d, i) => {
    const m = masterDrivers.findIndex(n => sameName(n, d.name));
    return `
    <div class="driverManageRow">
      <button class="removeHomeBtn" onclick="removeDriverFromHome('${d.id}')">Remove</button>
      <span class="driverOrder">${i + 1}</span>
      <b>${escapeHtml(d.name)}</b>
      <button class="moveBtn" title="Move up" onclick="moveDriver('${d.id}',-1)" ${i === 0 ? "disabled" : ""}>↑</button>
      <button class="moveBtn" title="Move down" onclick="moveDriver('${d.id}',1)" ${i === drivers.length - 1 ? "disabled" : ""}>↓</button>
      <button class="blueBtn" onclick="renameDriver(masterDrivers[${m}])">Edit</button>
      <button class="deleteBtn" onclick="deleteMasterDriver(masterDrivers[${m}])">Delete</button>
    </div>`;
  }).join("");

  const notOnHome = masterDrivers.map((name, m) => {
    if (drivers.some(d => sameName(d.name, name))) return "";
    return `
    <div class="driverManageRow">
      <button class="addHomeBtn" onclick="addDriverToHome(masterDrivers[${m}])">+ Add</button>
      <span></span>
      <b>${escapeHtml(name)}</b>
      <span></span>
      <span></span>
      <button class="blueBtn" onclick="renameDriver(masterDrivers[${m}])">Edit</button>
      <button class="deleteBtn" onclick="deleteMasterDriver(masterDrivers[${m}])">Delete</button>
    </div>`;
  }).join("");

  box.innerHTML =
    `<div class="driverListTitle">On home page (${drivers.length})</div>` +
    (onHome || `<div class="emptyText">No drivers on home page.</div>`) +
    `<div class="driverListTitle">Not on home page</div>` +
    (notOnHome || `<div class="emptyText">All drivers are on the home page.</div>`);
}

/* History */
const MAX_SAVED_HISTORIES = 30;

function saveHistory() {
  const stamp = new Date().toLocaleString("en-IN", { hour12: true });
  const item = {
    id: makeId(),
    savedAt: stamp,
    trips: JSON.parse(JSON.stringify(trips)),
    drivers: JSON.parse(JSON.stringify(drivers))
  };
  pushUndo();
  histories.unshift(item);
  // PERF FIX: histories had no cap, so every saved snapshot permanently
  // added a full trips+drivers copy that got re-touched by every future
  // pushUndo() and every saveData() write to sessionStorage. Keep only the
  // most recent MAX_SAVED_HISTORIES.
  if (histories.length > MAX_SAVED_HISTORIES) histories.length = MAX_SAVED_HISTORIES;
  saveData();

  const blob = new Blob([JSON.stringify(item, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `dispatch_history_${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  alert("History saved in browser storage. A JSON backup was also downloaded.");
}

function importHistoryJson(){
  document.getElementById("historyImportFile").click();
}

/**
 * Merge an imported history snapshot into the CURRENT board instead of
 * replacing it. Imported trips and drivers all get fresh ids so they can
 * never collide with (or silently overwrite) anything already on the
 * board — drivers are appended even if the name matches an existing
 * driver (duplicate names are fine, both columns are kept).
 */
function appendImportedBoard(historyItem) {
  const importedTrips = (historyItem.trips || []).map(t => ({
    ...t,
    id: makeId(),          // avoid id collisions with existing trips
    editing: false
  }));

  const importedDrivers = (historyItem.drivers || [])
    .map(normalizeDriver)
    .map(d => ({ ...d, id: makeId() }));  // avoid id collisions with existing drivers

  trips = trips.concat(importedTrips);
  drivers = drivers.concat(importedDrivers);

  saveData();
  importedTrips.forEach(t => cloudUpsertTrip(t));
  importedDrivers.forEach((d, i) => cloudUpsertDriver(d, drivers.length - importedDrivers.length + i));
  render();

  alert(`Added ${importedTrips.length} trip(s) and ${importedDrivers.length} driver(s) to the current board.`);
}

async function handleHistoryImport(event){
  const file = event.target.files[0];
  if(!file) return;

  try{
    const text = await file.text();
    const imported = JSON.parse(text);

    const historyItem = {
      id: imported.id || makeId(),
      savedAt: imported.savedAt || new Date().toLocaleString(),
      trips: imported.trips || [],
      drivers: imported.drivers || []
    };

    pushUndo();

    histories.unshift(historyItem);
    if (histories.length > MAX_SAVED_HISTORIES) histories.length = MAX_SAVED_HISTORIES;

    saveData();

    const importedTripCount = historyItem.trips.length;
    const importedDriverCount = historyItem.drivers.length;

    if (confirm(
      `History imported (saved to the History list).\n\n` +
      `Add its ${importedTripCount} trip(s) and ${importedDriverCount} driver(s) to your CURRENT board now?\n` +
      `(Your existing trips and drivers will be kept — this adds to them, it does not replace them.)`
    )) {
      appendImportedBoard(historyItem);
    }

    renderHistoryList();

  }catch(err){
    console.error(err);
    alert("Invalid history JSON file.");
  }

  event.target.value = "";
}

function openHistoryModal() {
  renderHistoryList();
  document.getElementById("historyModal").style.display = "flex";
}
function renderHistoryList() {
  const box = document.getElementById("historyList");
  box.innerHTML = histories.map(h => `
    <div class="historyRow">
      <div><b>${escapeHtml(h.savedAt)}</b><br><small>${h.trips.length} trips, ${h.drivers.length} drivers</small></div>
      <button onclick="loadHistory('${h.id}')">View/Load</button>
      <button class="deleteBtn" onclick="deleteHistory('${h.id}')">Delete</button>
    </div>`).join("") || `<div class="emptyText">No saved history.</div>`;
}
function loadHistory(id) {
  const h = histories.find(x => x.id === id);
  if (!h) return;
  if (confirm(`Load saved history from ${h.savedAt}? Current board will be replaced.`)) {
    pushUndo();
    trips = JSON.parse(JSON.stringify(h.trips));
    drivers = JSON.parse(JSON.stringify(h.drivers)).map(normalizeDriver);
    saveData();
    closeModal("historyModal");
    render();
  }
}
function deleteHistory(id) {
  pushUndo();
  histories = histories.filter(h => h.id !== id);
  saveData();
  renderHistoryList();
}

/* Clocks */
function updateClocks() {
  const now = new Date();
  document.getElementById("indiaTime").textContent = now.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata", hour12: true, hour: "numeric", minute: "2-digit", second: "2-digit"
  });
  document.getElementById("laTime").textContent = now.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles", hour12: true, hour: "numeric", minute: "2-digit", second: "2-digit"
  });
}

/* ==================== CSV IMPORT SECTION ==================== */
let importedRows = [];
let importedFormattedTrips = [];
let importedCurrentTrips = [];
let importedDisplayTrips = [];
let importedPatientCount = {};
let importedCurrentFilter = "all";

let importedPreviousTrips = [];
let importedNewTrips = [];
let importedRemovedTrips = [];

function importKeepText(v) {
  return String(v ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
}

function isPickupTimeText(v) {
  v = importKeepText(v);
  // Old: 6/30 11:47 PM  |  New: 6/30/2026  8:30:00 AM
  return /\d{1,2}\/\d{1,2}(\/\d{4})?\s+\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)/i.test(v) ||
         /\d{1,2}:\d{2}\s*(AM|PM)/i.test(v);
}

function getPickupTime(str) {
  str = importKeepText(str);
  let match = str.match(/(\d{1,2}:\d{2}(:\d{2})?)\s*(AM|PM)/i);
  if (match) {
    let time = match[1].split(":").slice(0, 2).join(":");
    return time + " " + match[3].toUpperCase();
  }
  let d = new Date(str);
  if (!isNaN(d)) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return str || "ASAP";
}

function setImportStatus(text, cls = "") {
  const el = document.getElementById("importStatus");
  if (!el) return;
  el.className = "importStatus " + cls;
  el.textContent = text;
}

function compareImportedWithPrevious() {
  importedNewTrips = [];
  importedRemovedTrips = [];
  if (!importedPreviousTrips.length || !importedFormattedTrips.length) return;

  const prevSet = new Set(importedPreviousTrips.map(t => `${t.passengerKey}|${t.pickupTime}`));
  const currentSet = new Set(importedFormattedTrips.map(t => `${t.passengerKey}|${t.pickupTime}`));

  importedNewTrips = importedFormattedTrips.filter(t => !prevSet.has(`${t.passengerKey}|${t.pickupTime}`));
  importedRemovedTrips = importedPreviousTrips.filter(t => !currentSet.has(`${t.passengerKey}|${t.pickupTime}`));
}

async function readImportedCSV() {
  try {
    const file = document.getElementById("importCsvFile").files[0];
    if (!file) {
      alert("Select CSV file");
      return;
    }

    setImportStatus("Reading CSV...", "loading");
    const text = await file.text();

    let data;
    if (window.Papa) {
      const result = Papa.parse(text, {
        header: false,
        skipEmptyLines: true,
        quoteChar: '"',
        escapeChar: '"',
        dynamicTyping: false
      });
      data = result.data || [];
    } else {
      data = text.split(/\r?\n/).filter(Boolean).map(line => line.split(","));
    }

    if (!data.length) {
      setImportStatus("No rows found", "error");
      return;
    }

    // Keep previous formatted set for New/Removed comparison
    if (importedFormattedTrips.length > 0) {
      importedPreviousTrips = importedFormattedTrips.map(t => ({ ...t }));
    }

    // Skip header row
    importedRows = data.slice(1);
    importedFormattedTrips = [];
    importedCurrentTrips = [];
    importedDisplayTrips = [];
    importedPatientCount = {};
    importedCurrentFilter = "all";
    importedNewTrips = [];
    importedRemovedTrips = [];

    document.getElementById("importSearchInput").value = "";
    document.getElementById("importTripList").innerHTML = "";
    updateImportCounts();
    setImportStatus(importedRows.length + " CSV rows loaded. Click FORMAT.", "done");
  } catch (err) {
    console.error(err);
    setImportStatus("Error: " + err.message, "error");
  }
}

function formatImportedTrips() {
  if (!importedRows.length) {
    alert("Upload CSV first");
    return;
  }

  let tempTrips = [];
  let nameCount = {};

  importedRows.forEach(r => {
    // Fix shifted columns when notes contain commas
    while (r.length > 21) {
      if (!isPickupTimeText(r[8]) && isPickupTimeText(r[9])) {
        r[7] = importKeepText(r[7] + ", " + r[8]).replace(/^"+|"+$/g, "");
        r.splice(8, 1);
      } else break;
    }

    if (r.length < 21) return;

    const tripId = importKeepText(r[0]);
    const passenger = importKeepText(r[17]);
    if (!tripId || !passenger) return;

    const key = passenger.toLowerCase();

    const trip = {
      tripId,
      passenger,
      passengerKey: key,
      passengerPhone: importKeepText(r[20]),
      pickupTime: getPickupTime(importKeepText(r[8])),
      pickupFull: importKeepText([r[3], r[4], r[5], r[6]].join(" ")),
      dropFull: importKeepText([r[9], r[10], r[11], r[12]].join(" ")),
      service: importedService(r[13]),
      pax: importKeepText(r[18]) || "1",
      notes: importKeepText(r[7]),
      added: false,
      line: ""
    };

    tempTrips.push(trip);
    nameCount[key] = (nameCount[key] || 0) + 1;
  });

  importedFormattedTrips = tempTrips.map(t => {
    const rtText = nameCount[t.passengerKey] > 1 ? " R/T" : "";
    const phoneText = t.passengerPhone ? " -- " + t.passengerPhone : "";
    t.line = `PU ${t.pickupTime} --- ${t.tripId} -- ${t.passenger}${phoneText}  ${t.service}${rtText} FROM ${t.pickupFull} TO ${t.dropFull} PAX:${t.pax} BILL TO KERN`;
    if (t.notes) t.line += "  -Notes: " + t.notes;
    return t;
  });

  importedFormattedTrips.sort((a, b) => timeToMinutes(a.pickupTime) - timeToMinutes(b.pickupTime));
  importedPatientCount = nameCount;
  importedCurrentTrips = importedFormattedTrips.slice();
  importedCurrentFilter = "all";

  compareImportedWithPrevious();
  searchImportedTrips();
  setImportStatus(importedFormattedTrips.length + " trips formatted", "done");
}

function importedService(serviceRaw) {
  let s = importKeepText(serviceRaw).toLowerCase();
  if (s.includes("curb") || s.includes("c2c") || s.includes("door") || s.includes("d2d")) return "AMB";
  if (s.includes("wheelchair") || s.includes("wheel chair") || s === "wc") return "WC";
  if (s.includes("gurney") || s === "gur") return "GUR";
  if (s.includes("bariatric") || s === "bar") return "BAR";
  return importKeepText(serviceRaw) || "AMB";
}

function applyImportedFilter(filterType) {
  importedCurrentFilter = filterType;
  if (filterType === "all") {
    importedCurrentTrips = importedFormattedTrips.slice();
  } else if (filterType === "single") {
    importedCurrentTrips = importedFormattedTrips.filter(t => importedPatientCount[t.passengerKey] === 1);
  } else if (filterType === "round") {
    importedCurrentTrips = importedFormattedTrips.filter(t => importedPatientCount[t.passengerKey] === 2);
  } else if (filterType === "multiple") {
    importedCurrentTrips = importedFormattedTrips.filter(t => importedPatientCount[t.passengerKey] >= 3);
  } else if (filterType === "new") {
    if (!importedNewTrips.length) {
      alert("No new trips");
      return;
    }
    importedCurrentTrips = importedNewTrips.slice();
  } else if (filterType === "removed") {
    if (!importedRemovedTrips.length) {
      alert("No removed trips");
      return;
    }
    importedCurrentTrips = importedRemovedTrips.map(t => ({
      ...t,
      line: "(REMOVED) " + t.line,
      added: true // cannot add removed trips
    }));
  }
  searchImportedTrips();
}

function sortImportedTrips() {
  if (!importedCurrentTrips.length) {
    alert("Format CSV first");
    return;
  }
  importedCurrentTrips.sort((a, b) => a.passenger.localeCompare(b.passenger));
  searchImportedTrips();
  setImportStatus("Sorted by patient name", "done");
}

function filterImportedEarlyTripsOnly() {
  if (!importedFormattedTrips.length) {
    alert("Format CSV first");
    return;
  }
  const groups = {};
  importedFormattedTrips.forEach(t => {
    if (!groups[t.passengerKey]) groups[t.passengerKey] = [];
    groups[t.passengerKey].push(t);
  });
  importedCurrentTrips = Object.keys(groups).map(key => {
    return groups[key].slice().sort((a, b) => timeToMinutes(a.pickupTime) - timeToMinutes(b.pickupTime))[0];
  });
  importedCurrentTrips.sort((a, b) => timeToMinutes(a.pickupTime) - timeToMinutes(b.pickupTime));
  importedCurrentFilter = "early";
  searchImportedTrips();
  setImportStatus("Showing earliest trip only for each patient", "done");
}

function detectImportedReturns() {
  if (!importedFormattedTrips.length) {
    alert("Format CSV first");
    return;
  }
  const groups = {};
  importedFormattedTrips.forEach(t => {
    if (!groups[t.passengerKey]) groups[t.passengerKey] = [];
    groups[t.passengerKey].push(t);
  });

  Object.keys(groups).forEach(key => {
    const arr = groups[key].slice().sort((a, b) => timeToMinutes(a.pickupTime) - timeToMinutes(b.pickupTime));
    if (arr.length < 2) return;
    const firstTrip = arr[0];
    const returnTimes = arr.slice(1).map(t => t.pickupTime).filter(time => time && time !== "11:47 PM");
    if (!returnTimes.length) return;

    firstTrip.line = firstTrip.line.replace(/\s+Return@[^\n]+/g, "");
    returnTimes.forEach(time => {
      if (!firstTrip.line.includes("Return@" + time)) firstTrip.line += " Return@" + time;
    });
  });

  searchImportedTrips();
  setImportStatus("Returns detected and added as Return@time", "done");
}

function searchImportedTrips() {
  const q = importKeepText(document.getElementById("importSearchInput").value).toLowerCase();
  importedDisplayTrips = q
    ? importedCurrentTrips.filter(t => t.line.toLowerCase().includes(q))
    : importedCurrentTrips.slice();
  renderImportedTrips();
  updateImportCounts();
}

function isImportedNewTrip(t) {
  return importedNewTrips.some(nt => nt.passengerKey === t.passengerKey && nt.pickupTime === t.pickupTime);
}

function addImportedTripToBoard(importTrip) {
  if (String(importTrip.line || "").startsWith("(REMOVED)")) {
    alert("Removed trips cannot be added");
    return;
  }
  pushUndo();
  const parsed = parseTrip(importTrip.line, "", "", importTrip.pickupTime, "");
  parsed.raw = importTrip.line;
  parsed.pickupTime = normalizeTime(importTrip.pickupTime) || "ASAP";
  parsed.returnTime = normalizeTime((importTrip.line.match(/Return@\s*(\d{1,2}:\d{2}\s*(?:AM|PM))/i) || [])[1] || "") || "R/T";
  parsed.passenger = importTrip.passenger || parsed.passenger;
  parsed.notes = "";
  parsed.service = importTrip.service || parsed.service;
  parsed.pickupStatus = "UNASSIGNED";
  parsed.returnStatus = "UNASSIGNED";
  trips.push(parsed);
  importTrip.added = true;
  saveData();
  cloudUpsertTrip(parsed);
  render();
  renderImportedTrips();
  setImportStatus("Trip added to All Added Trips", "done");
}

function addAllDisplayedTrips() {
  if (!importedDisplayTrips || !importedDisplayTrips.length) {
    alert("No trips to add");
    return;
  }
  const toAdd = importedDisplayTrips.filter(t => !t.added && !String(t.line || "").startsWith("(REMOVED)"));
  if (!toAdd.length) {
    alert("All displayed trips are already added (or are removed)");
    return;
  }

  pushUndo();
  toAdd.forEach(importTrip => {
    const parsed = parseTrip(importTrip.line, "", "", importTrip.pickupTime, "");
    parsed.raw = importTrip.line;
    parsed.pickupTime = normalizeTime(importTrip.pickupTime) || "ASAP";
    parsed.returnTime = normalizeTime((importTrip.line.match(/Return@\s*(\d{1,2}:\d{2}\s*(?:AM|PM))/i) || [])[1] || "") || "R/T";
    parsed.passenger = importTrip.passenger || parsed.passenger;
    parsed.notes = "";
    parsed.service = importTrip.service || parsed.service;
    parsed.pickupStatus = "UNASSIGNED";
    parsed.returnStatus = "UNASSIGNED";
    trips.push(parsed);
    importTrip.added = true;
    cloudUpsertTrip(parsed);
  });

  saveData();
  render();
  renderImportedTrips();
  setImportStatus(`Successfully added ${toAdd.length} trips to the board`, "done");
}

function renderImportedTrips() {
  const wrap = document.getElementById("importTripList");
  if (!wrap) return;
  wrap.innerHTML = "";

  if (importedDisplayTrips.length > 0) {
    const addAllContainer = document.createElement("div");
    addAllContainer.style.marginBottom = "12px";
    const addAllBtn = document.createElement("button");
    addAllBtn.className = "smallBtn blueBtn";
    addAllBtn.style.fontSize = "13px";
    addAllBtn.style.padding = "8px 16px";
    const pending = importedDisplayTrips.filter(t => !t.added && !String(t.line || "").startsWith("(REMOVED)")).length;
    addAllBtn.textContent = `ADD ALL DISPLAYED (${pending})`;
    addAllBtn.onclick = addAllDisplayedTrips;
    addAllContainer.appendChild(addAllBtn);
    wrap.appendChild(addAllContainer);
  }

  importedDisplayTrips.forEach((t, i) => {
    const row = document.createElement("div");
    row.className = "importTripRow" + (isImportedNewTrip(t) ? " importNewTrip" : "");

    const btn = document.createElement("button");
    btn.className = "importAddBtn" + (t.added ? " added" : "");
    btn.textContent = t.added ? "ADDED" : "ADD";
    btn.onclick = () => addImportedTripToBoard(t);

    const text = document.createElement("div");
    text.className = "importTripText";
    text.textContent = (i + 1) + ". " + t.line;

    row.appendChild(btn);
    row.appendChild(text);
    wrap.appendChild(row);
  });
}

function updateImportCounts() {
  const row = document.getElementById("importCountRow");
  if (!row) return;
  if (!importedFormattedTrips.length) {
    row.style.display = "none";
    row.innerHTML = "";
    return;
  }

  const names = Object.keys(importedPatientCount);
  const single = names.filter(n => importedPatientCount[n] === 1).length;
  const round = names.filter(n => importedPatientCount[n] === 2).length;
  const multiple = names.filter(n => importedPatientCount[n] >= 3).length;

  const active = (f) => importedCurrentFilter === f ? ' class="importCountActive"' : "";
  const hasPrev = importedPreviousTrips.length > 0;

  const newCls = "importCountNew" + (importedCurrentFilter === "new" ? " importCountActive" : "");
  const remCls = "importCountRemoved" + (importedCurrentFilter === "removed" ? " importCountActive" : "");
  const newSpan = hasPrev
    ? ` | <span class="${newCls}" onclick="applyImportedFilter('new')">New: ${importedNewTrips.length}</span>`
    : "";
  const removedSpan = hasPrev
    ? ` | <span class="${remCls}" onclick="applyImportedFilter('removed')">Removed: ${importedRemovedTrips.length}</span>`
    : "";

  row.style.display = "block";
  row.innerHTML =
    `Total trips: ${importedFormattedTrips.length} | Total patients: ${names.length} | ` +
    `<span onclick="applyImportedFilter('all')"${active("all")}>All</span> | ` +
    `<span onclick="applyImportedFilter('single')"${active("single")}>Single: ${single}</span> | ` +
    `<span onclick="applyImportedFilter('round')"${active("round")}>Round: ${round}</span> | ` +
    `<span onclick="applyImportedFilter('multiple')"${active("multiple")}>Multi: ${multiple}</span>` +
    newSpan + removedSpan +
    ` | Showing: ${importedDisplayTrips.length}`;
}

/* ===== Hover popup: shows the full trip details when hovering a Trip Details cell ===== */
let _tripPopEl = null;
let _tripPopTd = null;
let _tripPopRaf = 0;

function getTripPopEl() {
  if (!_tripPopEl) {
    _tripPopEl = document.createElement("div");
    _tripPopEl.id = "tripDetailPopup";
    _tripPopEl.className = "tripDetailPopup";
    document.body.appendChild(_tripPopEl);
  }
  return _tripPopEl;
}

function hideTripDetailPopup() {
  _tripPopTd = null;
  if (_tripPopEl) _tripPopEl.style.display = "none";
}

function positionTripDetailPopup(x, y) {
  const el = getTripPopEl();
  const gap = 14;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  let left = x + gap;
  let top = y + gap;
  if (left + w > window.innerWidth - 8) left = Math.max(8, x - w - gap);
  if (top + h > window.innerHeight - 8) top = Math.max(8, y - h - gap);
  el.style.left = left + "px";
  el.style.top = top + "px";
}

function showTripDetailPopup(td, x, y) {
  const tr = td.closest("tr[data-trip-id]");
  const t = tr && trips.find(v => v.id === tr.dataset.tripId);
  if (!t) return;
  const el = getTripPopEl();
  el.innerHTML = "";
  const body = document.createElement("div");
  body.className = "tripDetailPopupText";
  body.textContent = t.raw || "(no trip details)";
  const meta = document.createElement("div");
  meta.className = "tripDetailPopupMeta";
  meta.textContent = formatAddedAtFull(t.addedAt);
  el.appendChild(body);
  el.appendChild(meta);
  el.style.display = "block";
  _tripPopTd = td;
  positionTripDetailPopup(x, y);
}

function initTripDetailHover() {
  const list = document.getElementById("allTripsList");
  if (!list) return;

  list.addEventListener("mouseover", e => {
    // No popup over the ▾ actions button/menu
    if (e.target.closest(".tripActionWrap")) { hideTripDetailPopup(); return; }
    const td = e.target.closest('td[data-col="details"]');
    if (!td || td === _tripPopTd) return;
    // Don't cover the text while the user is editing this cell
    const ta = td.querySelector("textarea");
    if (ta && document.activeElement === ta) return;
    showTripDetailPopup(td, e.clientX, e.clientY);
  });

  list.addEventListener("mousemove", e => {
    if (!_tripPopTd || _tripPopRaf) return;
    const x = e.clientX, y = e.clientY;
    _tripPopRaf = requestAnimationFrame(() => {
      _tripPopRaf = 0;
      if (_tripPopTd) positionTripDetailPopup(x, y);
    });
  });

  list.addEventListener("mouseout", e => {
    if (!_tripPopTd) return;
    const to = e.relatedTarget;
    if (to && _tripPopTd.contains(to)) return;
    hideTripDetailPopup();
  });

  list.addEventListener("focusin", e => {
    if (e.target.closest('td[data-col="details"]')) hideTripDetailPopup();
  });

  // Hide when the page scrolls, but not when the details box itself is scrolled
  window.addEventListener("scroll", e => {
    if (e.target && e.target.tagName === "TEXTAREA") return;
    hideTripDetailPopup();
  }, true);
}

// Final initialization
saveData();
initTripDetailHover();
render();
updateUndoRedoButtons();
updateClocks();
setInterval(updateClocks, 1000);
initFirebase();