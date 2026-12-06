async function extractConversationFromPage(options) {
  const services = {
    "chatgpt.com": "ChatGPT", "chat.openai.com": "ChatGPT", "claude.ai": "Claude",
    "gemini.google.com": "Gemini", "perplexity.ai": "Perplexity", "www.perplexity.ai": "Perplexity",
    "notebooklm.google.com": "NotebookLM", "copilot.microsoft.com": "Copilot",
  };
  const aiService = window.location.protocol === "https:" && Object.prototype.hasOwnProperty.call(services, window.location.hostname) ? services[window.location.hostname] : null;
  if (!aiService) return { messages: [] };
  // Some layouts keep a hidden/empty main before the actual conversation, or
  // render the chat outside main. Speaker markers, not the first main, identify it.
  const scope = document.body;
  const navigation = "nav, aside, [role='navigation'], [role='menu']";
  const explicitRoles = {
    user: "[data-message-author-role='user']",
    assistant: "[data-message-author-role='assistant']",
  };
  const providers = {
    ChatGPT: {
      user: explicitRoles.user + ", article[data-turn='user'], [data-testid^='conversation-turn-'][data-turn='user']",
      assistant: explicitRoles.assistant + ", article[data-turn='assistant'], [data-testid^='conversation-turn-'][data-turn='assistant']",
      userBody: "[data-testid='user-message'], [data-message-author-role='user'], .whitespace-pre-wrap",
      assistantBody: "[data-message-author-role='assistant'], [data-message-content], .markdown, .prose",
    },
    Claude: {
      user: "[data-testid='user-message'], [data-message-author-role='user']",
      assistant: "[data-testid='assistant-message'], .font-claude-response, [data-message-author-role='assistant']",
      userBody: ".whitespace-pre-wrap", assistantBody: ".font-claude-response, .markdown",
    },
    Gemini: {
      user: "user-query, [data-test-id='user-query'], [data-message-author-role='user']",
      assistant: "model-response, [data-test-id='model-response'], [data-message-author-role='assistant']",
      userBody: ".query-text, .query-content", assistantBody: "message-content, .model-response-text, .markdown",
    },
    // Preserve the other services where the page explicitly marks each speaker.
    // Do not guess roles from alternating articles, menu items or arbitrary text.
    Perplexity: { ...explicitRoles, user: explicitRoles.user + ", [data-testid='user-query']", assistant: explicitRoles.assistant + ", [data-testid='answer']" },
    NotebookLM: { ...explicitRoles, user: explicitRoles.user + ", [data-testid='user-message']", assistant: explicitRoles.assistant + ", [data-testid='assistant-message']" },
    Copilot: { ...explicitRoles, user: explicitRoles.user + ", [data-testid='user-message']", assistant: explicitRoles.assistant + ", [data-testid='bot-message']" },
  };
  const config = providers[aiService];
  const selector = config.user + ", " + config.assistant;
  // A bounded retry accommodates UI hydration without collecting background
  // conversations, sending empty data, or waiting indefinitely.
  let messages = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    messages = readMessages();
    if (messages.length || attempt === 4) break;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  if (options?.diagnosticOnly === true) {
    return { diagnostic: buildDiagnostic(messages) };
  }
  return {
    aiService,
    url: window.location.href,
    conversationTitle: findTitle(),
    messages: messages.slice(-20),
  };

  function readMessages() {
    if (aiService === "ChatGPT") {
      const roleMessages = readCurrentChatGptMessages();
      if (roleMessages !== null) return roleMessages;
      const turnMessages = readChatGptTurns();
      if (turnMessages !== null) return turnMessages;
    }
    const nodes = Array.from(scope.querySelectorAll(selector));
    const nodeSet = new Set(nodes);
    return nodes.filter(node => {
      if (!isVisible(node) || node.closest(navigation)) return false;
      if (node.matches(config.user) && node.matches(config.assistant)) return false;
      const role = node.matches(config.user) ? "user" : "assistant";
      const opposite = role === "user" ? config.assistant : config.user;
      if (node.querySelector(opposite)) return false;
      // One DOM message may match multiple nested markers; keep its outer wrapper.
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (nodeSet.has(parent) && parent.matches(role === "user" ? config.user : config.assistant)
          && !parent.querySelector(opposite)) return false;
      }
      return true;
    }).map(node => {
      const role = node.matches(config.user) ? "user" : "assistant";
      const bodySelector = role === "user" ? config.userBody : config.assistantBody;
      const bodies = bodySelector ? Array.from(node.querySelectorAll(bodySelector)).filter(isVisible) : [];
      const outerBodies = bodies.filter(body => !bodies.some(parent => parent !== body && parent.contains(body)));
      const text = (outerBodies.length ? outerBodies : [node]).map(readBodyText).filter(Boolean).join("\n\n");
      return { role, text };
    }).filter(message => message.text.length > 0);
  }

  function readCurrentChatGptMessages() {
    const markerSelector = "[data-conversation-role='user'], [data-conversation-role='assistant']";
    const markers = Array.from(scope.querySelectorAll(markerSelector)).filter(marker => (
      isVisible(marker) && !marker.closest(navigation)
    ));
    if (!markers.length) return null;
    return markers.map(marker => {
      const role = marker.getAttribute("data-conversation-role");
      const body = findCurrentChatGptBody(marker);
      const text = body ? readBodyText(body) : "";
      return text ? { role, text } : null;
    }).filter(Boolean);
  }

  function findCurrentChatGptBody(marker) {
    const sibling = marker.nextElementSibling;
    if (sibling && isVisible(sibling) && !sibling.matches("input, textarea, [contenteditable='true']")) return sibling;
    const parent = marker.parentElement;
    if (!parent) return null;
    return Array.from(parent.children).find(child => (
      child !== marker && isVisible(child)
      && !child.matches("[data-conversation-role], input, textarea, [contenteditable='true']")
    )) || null;
  }

  function readChatGptTurns() {
    const turnSelector = "[data-testid^='conversation-turn-']";
    const turns = Array.from(scope.querySelectorAll(turnSelector)).filter(turn => {
      if (!isVisible(turn) || turn.closest(navigation)) return false;
      return !turn.parentElement?.closest(turnSelector);
    });
    if (!turns.length) return null;
    return turns.map(turn => {
      const role = findChatGptTurnRole(turn);
      if (!role) return null;
      const bodySelector = role === "user" ? config.userBody : config.assistantBody;
      const bodies = Array.from(turn.querySelectorAll(bodySelector)).filter(isVisible);
      const outerBodies = bodies.filter(body => !bodies.some(parent => parent !== body && parent.contains(body)));
      const text = outerBodies.map(readBodyText).filter(Boolean).join("\n\n");
      return text ? { role, text } : null;
    }).filter(Boolean);
  }

  function findChatGptTurnRole(turn) {
    const roleAttributes = ["data-turn", "data-message-author-role", "data-author"];
    for (const attribute of roleAttributes) {
      const value = String(turn.getAttribute(attribute) || "").toLowerCase();
      if (value === "user" || value === "assistant") return value;
    }
    const descendantRoles = new Set(Array.from(turn.querySelectorAll("[data-message-author-role]"))
      .map(node => String(node.getAttribute("data-message-author-role") || "").toLowerCase())
      .filter(value => value === "user" || value === "assistant"));
    if (descendantRoles.size === 1) return Array.from(descendantRoles)[0];
    if (descendantRoles.size > 1) return null;

    // Current ChatGPT turns expose the speaker through an accessibility heading
    // even when data-turn/data-message-author-role is absent. Only accept exact,
    // known speaker labels; never infer a role from turn order or CSS position.
    const userLabels = new Set(["you", "you said", "user", "user said", "あなた", "あなたの発言", "ユーザー", "ユーザーの発言"]);
    const assistantLabels = new Set(["chatgpt", "chatgpt said", "chatgptの発言", "chatgpt の発言", "assistant", "assistant said", "アシスタント", "アシスタントの発言"]);
    const markers = Array.from(turn.querySelectorAll("h1, h2, h3, h4, h5, h6, [aria-label]"));
    for (const marker of markers) {
      if (marker.closest("[data-message-content], [data-testid='user-message'], .markdown, .prose")) continue;
      const raw = marker.getAttribute("aria-label") || marker.textContent || "";
      const label = raw.replace(/\s+/g, " ").trim().replace(/[：:]$/, "").trim().toLowerCase();
      if (userLabels.has(label)) return "user";
      if (assistantLabels.has(label)) return "assistant";
    }
    return null;
  }

  function buildDiagnostic(extracted) {
    const currentMarkers = Array.from(scope.querySelectorAll("[data-conversation-role='user'], [data-conversation-role='assistant']"))
      .filter(marker => isVisible(marker) && !marker.closest(navigation));
    const bodies = currentMarkers.map(findCurrentChatGptBody).filter(Boolean);
    return {
      schemaVersion: 1,
      aiService,
      readyState: document.readyState,
      currentRoleMarkers: currentMarkers.length,
      currentUserMarkers: currentMarkers.filter(marker => marker.getAttribute("data-conversation-role") === "user").length,
      currentAssistantMarkers: currentMarkers.filter(marker => marker.getAttribute("data-conversation-role") === "assistant").length,
      bodyCandidates: bodies.length,
      nonEmptyBodies: bodies.filter(body => readBodyText(body).length > 0).length,
      legacyTurnWrappers: scope.querySelectorAll("[data-testid^='conversation-turn-']").length,
      legacyAuthorMarkers: scope.querySelectorAll("[data-message-author-role='user'], [data-message-author-role='assistant']").length,
      extractedMessages: extracted.length,
      extractedUserMessages: extracted.filter(message => message.role === "user").length,
      extractedAssistantMessages: extracted.filter(message => message.role === "assistant").length,
    };
  }

  function isVisible(element) {
    for (let current = element; current; current = current.parentElement) {
      if (current.hidden || current.getAttribute("aria-hidden") === "true") return false;
      const style = window.getComputedStyle(current);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
    }
    return true;
  }

  function readBodyText(element) {
    return read(element).replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    function read(node) {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent;
      if (node.nodeType !== Node.ELEMENT_NODE || !isVisible(node)
        || node.matches("button, [role='button'], input, textarea, select, nav, aside, [role='navigation'], [role='menu'], script, style, svg")) return "";
      if (node.tagName === "BR") return "\n";
      const text = Array.from(node.childNodes).map(read).join("");
      return /^(P|DIV|LI|PRE|BLOCKQUOTE|H[1-6]|TR)$/.test(node.tagName) ? "\n" + text + "\n" : text;
    }
  }

  function findTitle() {
    const selectors = "[data-testid='conversation-title'], [data-test-id='conversation-title'], [data-testid='chat-title'], h1";
    const heading = Array.from(scope.querySelectorAll(selectors)).filter(node => isVisible(node) && !node.closest(navigation)).map(readBodyText)
      .find(text => text && !/^(ChatGPT|Claude|Gemini|Perplexity|NotebookLM|Copilot)$/i.test(text));
    return String(heading || document.title || "").replace(/\s*[-|–—]\s*(ChatGPT|Claude|Gemini|Perplexity|NotebookLM|Copilot).*$/i, "")
      .replace(/\s+/g, " ").trim() || aiService + "の会話";
  }
}
