const elements = {
  repoName: document.querySelector("#repo-name"),
  error: document.querySelector("#error"),
  sourceFile: document.querySelector("#source-file"),
  analyze: document.querySelector("#analyze"),
  refresh: document.querySelector("#refresh"),
  changeSummary: document.querySelector("#change-summary"),
  changed: document.querySelector("#metric-changed"),
  affected: document.querySelector("#metric-affected"),
  tests: document.querySelector("#metric-tests"),
  risk: document.querySelector("#metric-risk"),
  graph: document.querySelector("#impact-graph"),
  graphEmpty: document.querySelector("#graph-empty"),
  impactList: document.querySelector("#impact-list"),
  impactTotal: document.querySelector("#impact-total"),
  limitations: document.querySelector("#limitations"),
};

const svgNamespace = "http://www.w3.org/2000/svg";
let repositoryAnalysis = null;
let currentImpacts = [];

function showError(message) {
  elements.error.textContent = message;
  elements.error.hidden = false;
}

function clearError() {
  elements.error.textContent = "";
  elements.error.hidden = true;
}

function createSvgElement(tag, attributes = {}) {
  const element = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

function renderGraph(impacts, edges) {
  elements.graph.replaceChildren();
  const visibleImpacts = impacts.slice(0, 60);
  if (visibleImpacts.length === 0) {
    elements.graphEmpty.hidden = false;
    return;
  }
  elements.graphEmpty.hidden = true;

  const coordinates = new Map();
  const levels = new Map();
  for (const impact of visibleImpacts) {
    if (!levels.has(impact.distance)) levels.set(impact.distance, []);
    levels.get(impact.distance).push(impact);
  }
  const maxLevel = Math.max(...levels.keys());
  const width = Math.max(520, (maxLevel + 1) * 230);
  let height = 0;
  for (const group of levels.values()) height = Math.max(height, group.length * 82 + 40);
  height = Math.max(height, 260);
  elements.graph.setAttribute("viewBox", `0 0 ${width} ${height}`);
  elements.graph.setAttribute("width", `${width}`);
  elements.graph.setAttribute("height", `${height}`);

  for (const [distance, group] of levels) {
    group.forEach((impact, index) => {
      coordinates.set(impact.file, {
        x: 32 + distance * 220,
        y: (height - group.length * 82) / 2 + index * 82 + 12,
      });
    });
  }

  const visible = new Set(visibleImpacts.map((impact) => impact.file));
  for (const edge of edges) {
    if (!visible.has(edge.from) || !visible.has(edge.to)) continue;
    const dependency = coordinates.get(edge.to);
    const dependent = coordinates.get(edge.from);
    if (dependency.x >= dependent.x) continue;
    elements.graph.append(createSvgElement("path", {
      d: `M ${dependency.x + 168} ${dependency.y + 26} C ${dependency.x + 194} ${dependency.y + 26}, ${dependent.x - 26} ${dependent.y + 26}, ${dependent.x} ${dependent.y + 26}`,
      class: "graph-edge",
    }));
  }

  for (const impact of visibleImpacts) {
    const position = coordinates.get(impact.file);
    const group = createSvgElement("g", {
      class: impact.distance === 0 ? "graph-node selected" : impact.isTest ? "graph-node test-node" : "graph-node",
      tabindex: "0",
      role: "button",
      "aria-label": `${impact.file}, ${impact.risk} risk, score ${impact.score}`,
    });
    const title = createSvgElement("title");
    title.textContent = `${impact.file} · ${impact.risk} risk · ${impact.score}`;
    group.append(title);
    group.append(createSvgElement("rect", {
      x: position.x,
      y: position.y,
      width: 168,
      height: 54,
      rx: 9,
    }));
    const label = createSvgElement("text", { x: position.x + 12, y: position.y + 22 });
    const shortLabel = impact.file.length > 23 ? `…${impact.file.slice(-22)}` : impact.file;
    label.textContent = shortLabel;
    const score = createSvgElement("text", {
      x: position.x + 12,
      y: position.y + 41,
      class: "graph-score",
    });
    score.textContent = `${impact.risk.toLowerCase()} risk · ${impact.score} points`;
    group.append(label, score);
    group.addEventListener("click", () => focusImpact(impact.file));
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        focusImpact(impact.file);
      }
    });
    elements.graph.append(group);
  }

  if (impacts.length > visibleImpacts.length) {
    const note = createSvgElement("text", { x: 18, y: height - 12, class: "graph-note" });
    note.textContent = `Showing top ${visibleImpacts.length} of ${impacts.length} impacted files`;
    elements.graph.append(note);
  }
}

function focusImpact(filePath) {
  const cards = [...elements.impactList.querySelectorAll("[data-file]")];
  for (const card of cards) {
    const selected = card.dataset.file === filePath;
    card.classList.toggle("focused", selected);
    if (selected) {
      card.open = true;
      card.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }
}

function renderImpacts(impacts) {
  currentImpacts = impacts;
  elements.impactList.replaceChildren();
  const testCount = impacts.filter((item) => item.isTest).length;
  const highRiskCount = impacts.filter((item) => item.risk === "High").length;
  elements.affected.textContent = `${impacts.length}`;
  elements.tests.textContent = `${testCount}`;
  elements.risk.textContent = `${highRiskCount}`;
  elements.impactTotal.textContent = `${impacts.length}`;

  if (impacts.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-impact";
    empty.textContent = "No changed source files found. Choose a file above to run a what-if analysis.";
    elements.impactList.append(empty);
    renderGraph([], []);
    return;
  }

  for (const impact of impacts) {
    const details = document.createElement("details");
    details.className = "impact-item";
    details.dataset.file = impact.file;
    details.open = impact.distance === 0;
    const summary = document.createElement("summary");
    const file = document.createElement("span");
    file.className = "impact-file";
    file.textContent = impact.file;
    const score = document.createElement("span");
    score.className = `risk-score ${impact.risk.toLowerCase()}`;
    score.textContent = `${impact.score} · ${impact.risk}`;
    summary.append(file, score);
    details.append(summary);

    const reasons = document.createElement("ul");
    reasons.className = "reason-list";
    for (const reasonText of impact.reasons) {
      const reason = document.createElement("li");
      reason.textContent = reasonText;
      reasons.append(reason);
    }
    details.append(reasons);
    elements.impactList.append(details);
  }
  renderGraph(impacts, repositoryAnalysis.edges);
}

function renderRepository(analysis) {
  repositoryAnalysis = analysis;
  elements.repoName.textContent = analysis.repository;
  elements.changed.textContent = `${analysis.changedFiles.length}`;
  elements.changeSummary.textContent = analysis.changedFiles.length > 0
    ? `${analysis.changedFiles.length} supported source file${analysis.changedFiles.length === 1 ? "" : "s"} changed in the working tree · ${analysis.ignoredChangedFiles} other changed file${analysis.ignoredChangedFiles === 1 ? "" : "s"} outside analysis`
    : `${analysis.totalFiles} supported source files indexed · no source changes detected in the working tree`;
  elements.sourceFile.replaceChildren();

  for (const filePath of analysis.files) {
    const option = document.createElement("option");
    option.value = filePath;
    option.textContent = filePath;
    elements.sourceFile.append(option);
  }
  const initialFile = analysis.changedFiles[0] ?? analysis.files[0];
  if (initialFile) elements.sourceFile.value = initialFile;
  elements.limitations.replaceChildren();
  for (const text of analysis.limitations) {
    const item = document.createElement("li");
    item.textContent = text;
    elements.limitations.append(item);
  }
  renderImpacts(analysis.impacts);
}

async function loadRepository() {
  clearError();
  elements.repoName.textContent = "Refreshing…";
  try {
    const response = await fetch("/api/analysis", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? "Could not analyze repository.");
    renderRepository(payload);
  } catch (error) {
    elements.repoName.textContent = "Repository unavailable";
    showError(error.message);
  }
}

async function analyzeSelectedFile() {
  if (!elements.sourceFile.value) {
    showError("No supported source files were found in this repository.");
    return;
  }
  clearError();
  elements.analyze.disabled = true;
  elements.analyze.textContent = "Analyzing…";
  try {
    const response = await fetch("/api/impact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files: [elements.sourceFile.value] }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? "Could not calculate impact.");
    renderImpacts(payload.impacts);
  } catch (error) {
    showError(error.message);
  } finally {
    elements.analyze.disabled = false;
    elements.analyze.innerHTML = 'Analyze impact <span aria-hidden="true">↗</span>';
  }
}

elements.analyze.addEventListener("click", analyzeSelectedFile);
elements.refresh.addEventListener("click", loadRepository);
loadRepository();
