import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

interface ActivityMetricsItem {
  readers?: number;
  views?: number;
  attendees?: number;
  inPersonAttendees?: number;
  timeSpent?: number;
  impact?: number;
  stars?: number;
  prs?: number;
  likes?: number;
  comments?: number;
  crossPostViews?: number;
  searchClicks?: number;
  searchImpressions?: number;
}

interface ActivityItem {
  id: string;
  programs: string[];
  activityType: string;
  contentType?: string;
  title: string;
  description?: string;
  url?: string;
  activityDate: string;
  quarter?: string;
  reach?: number;
  tags?: string[];
  metrics?: ActivityMetricsItem;
  source?: string;
  status?: string;
  isCrossPost?: boolean;
  canonicalParentId?: string;
  gdeCategory?: string;
  lastAdvocuReportedReach?: number;
}

interface SummaryData {
  totalActivities: number;
  totalReach: number;
  byProgram: Record<string, number>;
  byType: Record<string, number>;
  byContentType: Record<string, number>;
  byQuarter: Record<string, { count: number; reach: number }>;
  dateRange: { from?: string; to?: string };
}

interface AdapterInfo {
  id: string;
  name: string;
  mode: string;
  description: string;
  portalUrl?: string | null;
  supportedFormats: string[];
  supportsDirectSubmit: boolean;
}

interface HubState {
  activities: ActivityItem[];
  summary: SummaryData;
  adapters: AdapterInfo[];
  program: string;
  quarter: string;
  query: string;
  hasInitialResult: boolean;
}

const PROGRAM_PILLS: Array<{ id: string; label: string }> = [
  { id: "", label: "All" },
  { id: "gde", label: "gde" },
  { id: "aws-cb", label: "aws-cb" },
  { id: "aws-heroes", label: "aws-heroes" },
  { id: "github-stars", label: "github-stars" },
  { id: "cloudflare", label: "cloudflare" },
  { id: "microsoft-mvp", label: "microsoft-mvp" },
  { id: "sanity-ambassador", label: "sanity-ambassador" },
];

const FORM_PROGRAMS = [
  "gde",
  "aws-cb",
  "aws-heroes",
  "github-stars",
  "cloudflare",
  "microsoft-mvp",
  "sanity-ambassador",
  "generic",
];

const state: HubState = {
  activities: [],
  summary: {
    totalActivities: 0,
    totalReach: 0,
    byProgram: {},
    byType: {},
    byContentType: {},
    byQuarter: {},
    dateRange: {},
  },
  adapters: [],
  program: "",
  quarter: "",
  query: "",
  hasInitialResult: false,
};

const app = new App({ name: "CodingCat DevRel Hub", version: "0.2.0" }, {});

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showStatus(message: string, tone: "success" | "error" | "info" = "info"): void {
  const banner = byId<HTMLDivElement>("status-banner");
  const text = byId<HTMLSpanElement>("status-text");
  if (!banner || !text) return;
  banner.className = `status-banner visible ${tone}`;
  text.textContent = message;
}

function hideStatus(): void {
  const banner = byId<HTMLDivElement>("status-banner");
  if (banner) {
    banner.className = "status-banner";
  }
}

function computeReach(item: ActivityItem): number {
  if (typeof item.reach === "number") return item.reach;
  const m = item.metrics ?? {};
  return (
    (m.readers ?? 0) +
    (m.views ?? 0) +
    (m.attendees ?? 0) +
    (m.impact ?? 0) +
    (m.stars ?? 0) +
    (m.crossPostViews ?? 0)
  );
}

function getActivityAgeDays(activityDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(activityDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const activityUtc = Date.UTC(year, month - 1, day);
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.floor((todayUtc - activityUtc) / 86_400_000);
}

function renderReachBreakdown(item: ActivityItem): string {
  const m = item.metrics ?? {};
  const chips: string[] = [];

  if ((m.readers ?? 0) > 0) {
    chips.push(
      `<span class="pill pill-metric-mint">${(m.readers ?? 0).toLocaleString("en-US")} readers</span>`
    );
  }
  if ((m.views ?? 0) > 0) {
    chips.push(
      `<span class="pill pill-metric-mint">${(m.views ?? 0).toLocaleString("en-US")} views</span>`
    );
  }
  if ((m.attendees ?? 0) > 0) {
    chips.push(
      `<span class="pill pill-metric-mint">${(m.attendees ?? 0).toLocaleString("en-US")} attendees</span>`
    );
  }
  if ((m.crossPostViews ?? 0) > 0) {
    chips.push(
      `<span class="pill pill-metric-purple">+${(m.crossPostViews ?? 0).toLocaleString("en-US")} cross-post views</span>`
    );
  }
  if ((m.searchClicks ?? 0) > 0) {
    chips.push(
      `<span class="pill pill-metric">${(m.searchClicks ?? 0).toLocaleString("en-US")} search clicks</span>`
    );
  }
  if ((m.likes ?? 0) > 0) {
    chips.push(
      `<span class="pill pill-metric">${(m.likes ?? 0).toLocaleString("en-US")} likes</span>`
    );
  }
  if ((m.comments ?? 0) > 0) {
    chips.push(
      `<span class="pill pill-metric">${(m.comments ?? 0).toLocaleString("en-US")} comments</span>`
    );
  }

  if (chips.length === 0) return "";
  return `<div class="reach-breakdown-row">${chips.join("")}</div>`;
}

function renderProgramPills(): void {
  const container = byId<HTMLDivElement>("program-pills");
  if (!container) return;
  container.innerHTML = PROGRAM_PILLS.map((pill) => {
    const activeClass = state.program === pill.id ? " active" : "";
    const count = pill.id ? state.summary.byProgram[pill.id] ?? 0 : state.summary.totalActivities;
    const countSuffix = count > 0 ? ` (${count})` : "";
    return `<button type="button" class="filter-pill${activeClass}" data-program="${escapeHtml(pill.id)}">${escapeHtml(pill.label)}${countSuffix}</button>`;
  }).join("");

  container.querySelectorAll<HTMLButtonElement>(".filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.program = btn.dataset.program ?? "";
      syncExportProgramSelection();
      void fetchActivities();
    });
  });
}

function renderQuarterOptions(): void {
  const select = byId<HTMLSelectElement>("quarter-select");
  if (!select) return;

  const quarterSet = new Set<string>(Object.keys(state.summary.byQuarter ?? {}));
  if (state.quarter) quarterSet.add(state.quarter);

  const now = new Date();
  const currentQ = `${now.getUTCFullYear()}-Q${Math.floor(now.getUTCMonth() / 3) + 1}`;
  quarterSet.add(currentQ);

  const quarters = Array.from(quarterSet).sort().reverse();
  const optionsHtml = [
    `<option value="">All Quarters</option>`,
    ...quarters.map(
      (q) =>
        `<option value="${escapeHtml(q)}"${q === state.quarter ? " selected" : ""}>${escapeHtml(q)}</option>`
    ),
  ];
  select.innerHTML = optionsHtml.join("");
}

function renderExportProgramOptions(): void {
  const select = byId<HTMLSelectElement>("export-program-select");
  if (!select) return;

  const list =
    state.adapters.length > 0
      ? state.adapters
      : [
          { id: "generic", name: "Generic DevRel" },
          { id: "gde", name: "Google Developer Experts (Advocu)" },
          { id: "aws-cb", name: "AWS Community Builders" },
          { id: "aws-heroes", name: "AWS Heroes" },
          { id: "github-stars", name: "GitHub Stars" },
          { id: "cloudflare", name: "Cloudflare Champions" },
          { id: "microsoft-mvp", name: "Microsoft MVP" },
          { id: "sanity-ambassador", name: "Sanity Ambassador" },
        ];

  const currentVal = select.value || state.program || "generic";
  select.innerHTML = list
    .map(
      (adapter) =>
        `<option value="${escapeHtml(adapter.id)}"${adapter.id === currentVal ? " selected" : ""}>${escapeHtml(adapter.name)} (${escapeHtml(adapter.id)})</option>`
    )
    .join("");
}

function syncExportProgramSelection(): void {
  const select = byId<HTMLSelectElement>("export-program-select");
  if (!select) return;
  const target = state.program || "generic";
  const hasOption = Array.from(select.options).some((opt) => opt.value === target);
  if (hasOption) {
    select.value = target;
  }
}

function renderKpis(): void {
  const totalEl = byId<HTMLElement>("kpi-total");
  const rangeEl = byId<HTMLElement>("kpi-range");
  const reachEl = byId<HTMLElement>("kpi-reach");
  const gdeEl = byId<HTMLElement>("kpi-gde");
  const otherEl = byId<HTMLElement>("kpi-other");
  const otherDetailEl = byId<HTMLElement>("kpi-other-detail");

  const byProgram = state.summary.byProgram ?? {};
  const gdeCount = byProgram["gde"] ?? 0;
  const awsCount = (byProgram["aws-cb"] ?? 0) + (byProgram["aws-heroes"] ?? 0);
  const githubCount = byProgram["github-stars"] ?? 0;
  const cloudflareCount = byProgram["cloudflare"] ?? 0;

  if (totalEl) totalEl.textContent = String(state.summary.totalActivities ?? 0);
  if (reachEl) reachEl.textContent = (state.summary.totalReach ?? 0).toLocaleString("en-US");
  if (gdeEl) gdeEl.textContent = String(gdeCount);
  if (otherEl) otherEl.textContent = String(awsCount + githubCount + cloudflareCount);
  if (otherDetailEl) {
    otherDetailEl.textContent = `AWS ${awsCount}, GitHub ${githubCount}, Cloudflare ${cloudflareCount}`;
  }
  if (rangeEl) {
    const from = state.summary.dateRange?.from;
    const to = state.summary.dateRange?.to;
    rangeEl.textContent = from && to ? `${from} to ${to}` : "All logged items";
  }
}

function statusPillClass(status?: string): string {
  if (status === "submitted") return "pill-status-submitted";
  if (status === "advocu_error") return "pill-status-error";
  return "pill-status-default";
}

function renderLedger(): void {
  const listEl = byId<HTMLDivElement>("ledger-list");
  const countEl = byId<HTMLSpanElement>("ledger-count-label");
  if (!listEl) return;

  if (countEl) {
    countEl.textContent = `${state.activities.length} shown`;
  }

  if (state.activities.length === 0) {
    listEl.innerHTML = `<div class="empty-state">No activities match the current filters. Click <strong>+ Log Activity</strong> above to add one.</div>`;
    return;
  }

  listEl.innerHTML = state.activities
    .map((item) => {
      const reach = computeReach(item);
      const programsHtml = (item.programs ?? [])
        .map((p) => `<span class="pill pill-program">${escapeHtml(p)}</span>`)
        .join("");
      const tagsHtml = (item.tags ?? [])
        .slice(0, 6)
        .map((tag) => `<span class="pill pill-tag">${escapeHtml(tag)}</span>`)
        .join("");
      const statusText = item.status ?? "logged";
      const titleHtml = item.url
        ? `<a class="activity-title-link" href="${escapeHtml(item.url)}" data-external-url="${escapeHtml(item.url)}">${escapeHtml(item.title)}</a>`
        : `<span class="activity-title-link">${escapeHtml(item.title)}</span>`;

      const typeInfo = [item.activityType, item.contentType, item.source]
        .filter(Boolean)
        .map((val) => escapeHtml(String(val)))
        .join(" / ");

      const descHtml = item.description
        ? `<p class="activity-desc">${escapeHtml(item.description)}</p>`
        : "";

      const isCrossPost = Boolean(item.isCrossPost || item.canonicalParentId);
      const crossPostBadge = isCrossPost
        ? `<span class="pill pill-crosspost" title="Syndicated cross-post rolled into canonical activity">Cross-post</span>`
        : "";

      const ageDays = getActivityAgeDays(item.activityDate);
      const isMaturing = ageDays !== null && ageDays >= 0 && ageDays < 14;
      const maturingBadge = isMaturing
        ? `<span class="pill pill-maturing" title="Published ${ageDays}d ago. Wait 14 days for view counts to settle per GDE guidelines.">&lt; 14d</span>`
        : "";

      const breakdownHtml = renderReachBreakdown(item);

      return `
        <article class="activity-card">
          <div class="activity-top">
            <div>
              ${titleHtml}
              <div class="activity-meta-line">
                <span>${escapeHtml(item.activityDate)}</span>
                ${item.quarter ? `<span>(${escapeHtml(item.quarter)})</span>` : ""}
                <span>${typeInfo}</span>
              </div>
            </div>
            <div class="badge-row">
              ${crossPostBadge}
              ${maturingBadge}
              <span class="reach-stat">${reach.toLocaleString("en-US")} reach</span>
              <span class="pill ${statusPillClass(statusText)}">${escapeHtml(statusText)}</span>
            </div>
          </div>
          ${breakdownHtml}
          ${descHtml}
          <div class="badge-row">
            ${programsHtml}
            ${tagsHtml}
          </div>
        </article>
      `;
    })
    .join("");

  listEl.querySelectorAll<HTMLAnchorElement>("a[data-external-url]").forEach((anchor) => {
    anchor.addEventListener("click", (event) => {
      event.preventDefault();
      const targetUrl = anchor.dataset.externalUrl;
      if (!targetUrl) return;
      void openExternalLink(targetUrl);
    });
  });
}

async function openExternalLink(url: string): Promise<void> {
  try {
    if (app.getHostCapabilities()?.openLinks) {
      await app.openLink({ url });
      return;
    }
  } catch {
    // Fallback below if host rejects or lacks openLinks
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function renderAll(): void {
  renderKpis();
  renderProgramPills();
  renderQuarterOptions();
  renderExportProgramOptions();
  renderLedger();
}

function applyStructuredPayload(payload: Record<string, unknown> | undefined): void {
  if (!payload) return;
  state.hasInitialResult = true;

  if (Array.isArray(payload.activities)) {
    state.activities = payload.activities as ActivityItem[];
  }
  if (payload.summary && typeof payload.summary === "object") {
    state.summary = payload.summary as SummaryData;
  }
  if (Array.isArray(payload.adapters)) {
    state.adapters = payload.adapters as AdapterInfo[];
  }
  if (payload.filters && typeof payload.filters === "object") {
    const f = payload.filters as Record<string, unknown>;
    if (typeof f.program === "string") state.program = f.program;
    if (typeof f.quarter === "string") state.quarter = f.quarter;
    if (typeof f.query === "string") state.query = f.query;
    const searchInput = byId<HTMLInputElement>("search-input");
    if (searchInput) searchInput.value = state.query;
  }

  renderAll();
  syncExportProgramSelection();
}

async function fetchActivities(): Promise<void> {
  if (!app.getHostCapabilities()?.serverTools) {
    renderAll();
    return;
  }
  try {
    const args: Record<string, unknown> = { limit: 200 };
    if (state.program) args.program = state.program;
    if (state.quarter) args.quarter = state.quarter;
    if (state.query) args.query = state.query;

    const result = await app.callServerTool({
      name: "list_activities",
      arguments: args,
    });
    if (result.isError) {
      showStatus("Failed to load activities from server.", "error");
      return;
    }
    applyStructuredPayload(result.structuredContent as Record<string, unknown> | undefined);
  } catch (err) {
    showStatus(`Could not refresh activities: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

async function reloadDevRelHub(): Promise<void> {
  if (!app.getHostCapabilities()?.serverTools) {
    renderAll();
    return;
  }
  const args: Record<string, unknown> = { limit: 200 };
  if (state.program) args.program = state.program;
  if (state.quarter) args.quarter = state.quarter;
  if (state.query) args.query = state.query;

  const result = await app.callServerTool({
    name: "open_devrel_hub",
    arguments: args,
  });
  if (result.isError) {
    showStatus("Metrics synced, but reloading DevRel Hub failed.", "error");
    return;
  }
  applyStructuredPayload(result.structuredContent as Record<string, unknown> | undefined);
}

async function handleRefreshMetrics(): Promise<void> {
  if (!app.getHostCapabilities()?.serverTools) {
    showStatus("Server tools capability is unavailable in this preview.", "error");
    return;
  }

  const btn = byId<HTMLButtonElement>("refresh-metrics-btn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Syncing Metrics...";
  }
  showStatus("Refreshing real analytics metrics across configured sources...", "info");

  try {
    const result = await app.callServerTool({
      name: "sync_metrics",
      arguments: { dryRun: false },
    });
    if (result.isError) {
      const firstText = result.content?.find((c) => c.type === "text");
      showStatus(
        firstText && "text" in firstText ? String(firstText.text) : "Metrics refresh failed.",
        "error"
      );
      return;
    }

    const sc = result.structuredContent as Record<string, unknown> | undefined;
    const updatedCount = typeof sc?.updatedCount === "number" ? sc.updatedCount : 0;
    const crossPostsLinked = typeof sc?.crossPostsLinked === "number" ? sc.crossPostsLinked : 0;
    const checked = Array.isArray(sc?.sourcesChecked)
      ? (sc.sourcesChecked as string[]).join(", ")
      : "";

    await reloadDevRelHub();

    const suffix = checked ? ` (${checked})` : "";
    showStatus(
      `Metrics refreshed: ${updatedCount} activities updated, ${crossPostsLinked} cross-posts linked${suffix}.`,
      "success"
    );
  } catch (err) {
    showStatus(
      `Metrics refresh failed: ${err instanceof Error ? err.message : String(err)}`,
      "error"
    );
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Refresh Metrics";
    }
  }
}

async function fetchAdapters(): Promise<void> {
  if (!app.getHostCapabilities()?.serverTools) return;
  try {
    const result = await app.callServerTool({
      name: "list_adapters",
      arguments: {},
    });
    const sc = result.structuredContent as Record<string, unknown> | undefined;
    if (sc && Array.isArray(sc.adapters)) {
      state.adapters = sc.adapters as AdapterInfo[];
      renderExportProgramOptions();
      syncExportProgramSelection();
    }
  } catch {
    // Non-fatal; fallback options remain available
  }
}

async function handleExport(format: "markdown" | "csv" | "json"): Promise<void> {
  const select = byId<HTMLSelectElement>("export-program-select");
  const program = select?.value || state.program || "generic";
  if (!app.getHostCapabilities()?.serverTools) {
    showStatus("Server tools capability is unavailable in this preview.", "error");
    return;
  }

  showStatus(`Generating ${format.toUpperCase()} export for ${program}...`, "info");
  try {
    const args: Record<string, unknown> = { program, format };
    if (state.quarter) args.quarter = state.quarter;

    const result = await app.callServerTool({
      name: "export_report",
      arguments: args,
    });
    if (result.isError) {
      const firstText = result.content?.find((c) => c.type === "text");
      showStatus(
        firstText && "text" in firstText ? String(firstText.text) : "Export failed.",
        "error"
      );
      return;
    }
    const sc = result.structuredContent as Record<string, unknown> | undefined;
    const content = typeof sc?.content === "string" ? sc.content : "";
    const filename = typeof sc?.filename === "string" ? sc.filename : `${program}-report.${format}`;

    const wrap = byId<HTMLDivElement>("export-preview-wrap");
    const pre = byId<HTMLPreElement>("export-preview");
    const nameEl = byId<HTMLSpanElement>("export-filename");
    if (pre) pre.textContent = content;
    if (nameEl) nameEl.textContent = filename;
    if (wrap) wrap.classList.add("open");

    showStatus(`Generated ${filename} (${sc?.count ?? 0} activities).`, "success");
  } catch (err) {
    showStatus(`Export failed: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

function setupFormControls(): void {
  const programsWrap = byId<HTMLDivElement>("f-programs");
  if (programsWrap) {
    programsWrap.innerHTML = FORM_PROGRAMS.map((prog) => {
      const checked = prog === "gde" ? " checked" : "";
      return `
        <label class="program-check">
          <input type="checkbox" name="programs" value="${escapeHtml(prog)}"${checked} />
          <span>${escapeHtml(prog)}</span>
        </label>
      `;
    }).join("");
  }

  const dateInput = byId<HTMLInputElement>("f-date");
  if (dateInput && !dateInput.value) {
    dateInput.value = new Date().toISOString().slice(0, 10);
  }

  const formPanel = byId<HTMLElement>("log-form-panel");
  const toggleBtn = byId<HTMLButtonElement>("toggle-log-btn");
  const cancelBtn = byId<HTMLButtonElement>("cancel-log-btn");

  toggleBtn?.addEventListener("click", () => {
    formPanel?.classList.toggle("open");
  });
  cancelBtn?.addEventListener("click", () => {
    formPanel?.classList.remove("open");
  });

  const form = byId<HTMLFormElement>("log-activity-form");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!app.getHostCapabilities()?.serverTools) {
      showStatus("Server tools capability is unavailable.", "error");
      return;
    }

    const title = byId<HTMLInputElement>("f-title")?.value.trim() ?? "";
    const url = byId<HTMLInputElement>("f-url")?.value.trim() ?? "";
    const activityDate = byId<HTMLInputElement>("f-date")?.value.trim() ?? "";
    const activityType = byId<HTMLSelectElement>("f-type")?.value ?? "content-creation";
    const contentType = byId<HTMLSelectElement>("f-content-type")?.value ?? "Articles";
    const readersRaw = byId<HTMLInputElement>("f-readers")?.value.trim() ?? "";
    const tagsRaw = byId<HTMLInputElement>("f-tags")?.value.trim() ?? "";
    const description = byId<HTMLTextAreaElement>("f-description")?.value.trim() ?? "";

    const selectedPrograms = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[name="programs"]:checked')
    ).map((el) => el.value);

    const payload: Record<string, unknown> = {
      title,
      activityDate,
      activityType,
      contentType,
      description,
      programs: selectedPrograms.length > 0 ? selectedPrograms : ["generic"],
    };

    if (url) payload.url = url;
    if (readersRaw) {
      const readers = Number.parseInt(readersRaw, 10);
      if (!Number.isNaN(readers) && readers >= 0) {
        payload.metrics = { readers };
      }
    }
    if (tagsRaw) {
      payload.tags = tagsRaw
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
    }

    showStatus("Saving activity to local ledger...", "info");
    try {
      const result = await app.callServerTool({
        name: "log_activity",
        arguments: payload,
      });
      if (result.isError) {
        const firstText = result.content?.find((c) => c.type === "text");
        showStatus(
          firstText && "text" in firstText ? String(firstText.text) : "Failed to log activity.",
          "error"
        );
        return;
      }

      const sc = result.structuredContent as Record<string, unknown> | undefined;
      const isDup = Boolean(sc?.duplicate);
      showStatus(
        isDup ? "Activity merged with existing URL entry." : "Activity saved to local ledger.",
        "success"
      );
      form.reset();
      if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);
      formPanel?.classList.remove("open");
      await fetchActivities();
    } catch (err) {
      showStatus(`Failed to log activity: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  });
}

function setupEventListeners(): void {
  byId<HTMLButtonElement>("dismiss-status-btn")?.addEventListener("click", hideStatus);
  byId<HTMLButtonElement>("refresh-metrics-btn")?.addEventListener("click", () => {
    void handleRefreshMetrics();
  });
  byId<HTMLButtonElement>("refresh-btn")?.addEventListener("click", () => {
    void fetchActivities();
  });

  const searchInput = byId<HTMLInputElement>("search-input");
  const quarterSelect = byId<HTMLSelectElement>("quarter-select");
  const applyFilterBtn = byId<HTMLButtonElement>("apply-filter-btn");

  const runFilter = () => {
    state.query = searchInput?.value.trim() ?? "";
    state.quarter = quarterSelect?.value ?? "";
    void fetchActivities();
  };

  applyFilterBtn?.addEventListener("click", runFilter);
  quarterSelect?.addEventListener("change", runFilter);
  searchInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      runFilter();
    }
  });

  document.querySelectorAll<HTMLButtonElement>(".export-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const format = btn.dataset.exportFormat as "markdown" | "csv" | "json" | undefined;
      if (format) void handleExport(format);
    });
  });

  byId<HTMLButtonElement>("close-export-btn")?.addEventListener("click", () => {
    byId<HTMLDivElement>("export-preview-wrap")?.classList.remove("open");
  });

  byId<HTMLButtonElement>("copy-export-btn")?.addEventListener("click", async () => {
    const text = byId<HTMLPreElement>("export-preview")?.textContent ?? "";
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const temp = document.createElement("textarea");
        temp.value = text;
        document.body.appendChild(temp);
        temp.select();
        document.execCommand("copy");
        document.body.removeChild(temp);
      }
      showStatus("Export copied to clipboard.", "success");
    } catch {
      showStatus("Unable to access clipboard in this frame. Select and copy from the preview pane.", "info");
    }
  });
}

// Register MCP App handlers BEFORE app.connect() so no initial notification is missed.
app.ontoolinput = (params) => {
  const args = params.arguments as Record<string, unknown> | undefined;
  if (args) {
    if (typeof args.program === "string") state.program = args.program;
    if (typeof args.quarter === "string") state.quarter = args.quarter;
    if (typeof args.query === "string") state.query = args.query;
  }
  const listEl = byId<HTMLDivElement>("ledger-list");
  if (listEl && !state.hasInitialResult) {
    listEl.innerHTML = `<div class="empty-state">Loading DevRel activities...</div>`;
  }
};

app.ontoolresult = (result) => {
  const sc = result.structuredContent as Record<string, unknown> | undefined;
  applyStructuredPayload(sc);
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
};

async function init(): Promise<void> {
  setupFormControls();
  setupEventListeners();
  renderAll();

  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) {
      applyDocumentTheme(ctx.theme);
    }
    if (ctx?.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables);
    }

    if (!state.hasInitialResult && app.getHostCapabilities()?.serverTools) {
      await Promise.all([fetchAdapters(), fetchActivities()]);
    }
  } catch {
    // Allow standalone static preview without crashing when opened outside an MCP host
    renderAll();
  }
}

void init();
