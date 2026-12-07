'use strict';

function createChatPrefs() {
  const byChat = new Map();

  function entry(chat) {
    let e = byChat.get(chat);
    if (!e) {
      e = {};
      byChat.set(chat, e);
    }
    return e;
  }

  function modeOf(chat, fallback) {
    return byChat.get(chat)?.mode ?? fallback;
  }

  function modelOf(chat, fallback) {
    return byChat.get(chat)?.model ?? fallback;
  }

  // Empty string is a real choice (CLI default), so unset and '' must differ.
  function effortOf(chat, fallback) {
    const e = byChat.get(chat);
    return e && 'effort' in e ? e.effort : fallback;
  }

  function setMode(chat, mode) {
    entry(chat).mode = mode;
    return mode;
  }

  function setModel(chat, model) {
    entry(chat).model = model;
    return model;
  }

  function setEffort(chat, effort) {
    entry(chat).effort = effort;
    return effort;
  }

  function providerOf(chat, fallback) {
    return byChat.get(chat)?.provider ?? fallback;
  }

  function setProvider(chat, provider) {
    entry(chat).provider = provider;
    return provider;
  }

  // The teammate a chat was started as, whose instructions every session the
  // chat starts is given. Null clears it: the chat is a plain one again.
  function teammateOf(chat) {
    return byChat.get(chat)?.teammate ?? null;
  }

  function chatsOf(teammate) {
    return [...byChat].filter(([, e]) => e.teammate === teammate).map(([chat]) => chat);
  }

  function setTeammate(chat, teammate) {
    entry(chat).teammate = teammate || null;
    return teammate || null;
  }

  /* Whether Conn keeps this chat's session small (phase 5b): on unless the
     person turned it off for this chat in the meter's popover. */
  function managesSize(chat) {
    return byChat.get(chat)?.manageSize !== false;
  }

  function setManageSize(chat, on) {
    entry(chat).manageSize = !!on;
    return !!on;
  }

  function resolve(chat, defaults = {}) {
    return {
      mode: modeOf(chat, defaults.mode),
      model: modelOf(chat, defaults.model),
      effort: effortOf(chat, defaults.effort),
      provider: providerOf(chat, defaults.provider),
    };
  }

  function forget(chat) {
    byChat.delete(chat);
  }

  function clear() {
    byChat.clear();
  }

  return {
    modeOf, modelOf, effortOf, providerOf, setMode, setModel, setEffort, setProvider,
    teammateOf, chatsOf, setTeammate, managesSize, setManageSize, resolve, forget, clear,
  };
}

module.exports = { createChatPrefs };
