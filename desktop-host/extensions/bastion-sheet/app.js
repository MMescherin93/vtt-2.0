const EXT_ID = 'bastion-sheet'
const STORAGE_KEY = 'bastion-sheet-v1'
const MAX_CHARS = 30
const MAX_TEXT = 120
const MAX_FEATURES = 4000
const MAX_SCAR = 180
const MAX_INVENTORY_TEXT = 160
const MAX_NUMBER = 99
const INVENTORY_SLOTS = 9
const SCAR_SLOTS = 5

const ABILITIES = [
  { id: 'strength', label: 'Сила', hint: 'Мощь и стойкость.' },
  { id: 'dexterity', label: 'Ловкость', hint: 'Быстрота и точность.' },
  { id: 'charisma', label: 'Харизма', hint: 'Обаяние и уверенность в себе.' }
]

const TEXT_FIELDS = ['name', 'career', 'money', 'debt', 'features']
const NUMERIC_FIELDS = new Set(['hp', 'strength', 'dexterity', 'charisma', 'armor'])

const $ = (id) => document.getElementById(id)

function makeId() {
  try {
    return `b_${crypto.randomUUID().slice(0, 8)}`
  } catch {
    return `b_${Math.random().toString(36).slice(2, 10)}`
  }
}

function asText(value, maxLength) {
  return typeof value === 'string' ? value.slice(0, maxLength) : ''
}

function normalizeNumber(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return ''
    return String(Math.max(0, Math.min(MAX_NUMBER, Math.round(value))))
  }
  if (typeof value !== 'string') return ''
  const digits = value.replace(/\D/g, '').slice(0, 3)
  if (!digits) return ''
  return String(Math.min(MAX_NUMBER, parseInt(digits, 10)))
}

function normalizeTypedNumber(value) {
  const digits = String(value).replace(/\D/g, '').slice(0, 3)
  if (!digits) return ''
  return String(Math.min(MAX_NUMBER, parseInt(digits, 10)))
}

/* ------------------------------------------------------------------ */
/* Состояние                                                          */
/* ------------------------------------------------------------------ */

function blankFields() {
  return {
    name: '',
    career: '',
    money: '',
    debt: '',
    features: '',
    hp: '',
    strength: '',
    dexterity: '',
    charisma: '',
    armor: '',
    scars: Array.from({ length: SCAR_SLOTS }, () => ''),
    inventory: Array.from({ length: INVENTORY_SLOTS }, () => ({
      text: '',
      bulky: false,
      blast: false
    }))
  }
}

function normalizeFields(raw) {
  const fields = blankFields()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fields

  for (const key of TEXT_FIELDS) {
    fields[key] = asText(raw[key], key === 'features' ? MAX_FEATURES : MAX_TEXT)
  }
  for (const key of NUMERIC_FIELDS) fields[key] = normalizeNumber(raw[key])

  if (Array.isArray(raw.scars)) {
    for (let index = 0; index < SCAR_SLOTS; index += 1) {
      fields.scars[index] = asText(raw.scars[index], MAX_SCAR)
    }
  }

  if (Array.isArray(raw.inventory)) {
    for (let index = 0; index < INVENTORY_SLOTS; index += 1) {
      const item = raw.inventory[index]
      if (!item || typeof item !== 'object') continue
      fields.inventory[index] = {
        text: asText(item.text, MAX_INVENTORY_TEXT),
        bulky: item.bulky === true,
        blast: item.blast === true
      }
    }
  }

  return fields
}

function blankCharacter(fields) {
  return { id: makeId(), fields: normalizeFields(fields) }
}

function blankRoster() {
  const character = blankCharacter()
  return { version: 1, currentId: character.id, chars: [character] }
}

function normalizeRoster(raw) {
  if (!raw || typeof raw !== 'object') return blankRoster()
  const source = Array.isArray(raw.chars) ? raw.chars : []
  if (source.length === 0) return blankRoster()

  const seen = new Set()
  const chars = []
  for (const item of source.slice(0, MAX_CHARS)) {
    if (!item || typeof item !== 'object') continue
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : makeId()
    while (seen.has(id)) id = makeId()
    seen.add(id)
    const rawFields = item.fields && typeof item.fields === 'object' ? item.fields : item
    chars.push({ id, fields: normalizeFields(rawFields) })
  }
  if (chars.length === 0) return blankRoster()

  let currentId = typeof raw.currentId === 'string' ? raw.currentId : ''
  if (!chars.some((character) => character.id === currentId)) currentId = chars[0].id
  return { version: 1, currentId, chars }
}

let roster = blankRoster()
let state = roster.chars[0].fields
let saveTimer = 0
let remoteConnected = false
let lastSentJson = null
let dirty = false

function currentChar() {
  return roster.chars.find((character) => character.id === roster.currentId) || roster.chars[0]
}

function charLabel(character, index) {
  const name = String(character.fields.name || '').trim()
  return name || `Персонаж ${index + 1}`
}

function snapshot() {
  const character = currentChar()
  if (character) character.fields = state
  return { version: 1, currentId: roster.currentId, chars: roster.chars }
}

function hasMeaningfulContent() {
  return roster.chars.some(({ fields }) => {
    if (TEXT_FIELDS.some((key) => fields[key] !== '')) return true
    if ([...NUMERIC_FIELDS].some((key) => fields[key] !== '')) return true
    if (fields.scars.some((line) => line !== '')) return true
    return fields.inventory.some((item) => item.text !== '' || item.bulky || item.blast)
  })
}

/* ------------------------------------------------------------------ */
/* Связь с VTT и локальным резервом                                   */
/* ------------------------------------------------------------------ */

function setStatus(text) {
  const status = $('status')
  if (status) status.textContent = text
}

function postToParent(message) {
  if (window.parent === window) return
  try {
    window.parent.postMessage({ __vttExt: EXT_ID, ...message }, '*')
  } catch {
    // окно могли уже закрыть
  }
}

function sendTitle() {
  const character = currentChar()
  const name = character ? String(character.fields.name || '').trim().slice(0, 80) : ''
  postToParent({ type: 'title', title: name ? `Бастион — ${name}` : 'Бастион — лист персонажа' })
}

function postChat(text) {
  postToParent({ type: 'chat', text })
}

function loadLocalRoster() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? normalizeRoster(JSON.parse(raw)) : blankRoster()
  } catch {
    return blankRoster()
  }
}

function commitSave() {
  window.clearTimeout(saveTimer)
  saveTimer = 0
  const payload = snapshot()
  let json
  try {
    json = JSON.stringify(payload)
  } catch {
    dirty = false
    return
  }

  try {
    localStorage.setItem(STORAGE_KEY, json)
  } catch {
    // локальный резерв не критичен
  }

  if (!remoteConnected) {
    dirty = false
    setStatus('сохранено локально')
    return
  }
  if (json === lastSentJson) {
    dirty = false
    return
  }

  lastSentJson = json
  dirty = false
  setStatus('общее · сохраняется…')
  postToParent({ type: 'setMetadata', state: payload })
}

function scheduleSave() {
  dirty = true
  setStatus('есть изменения…')
  window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(commitSave, 180)
}

function applyRemote(raw) {
  const next = normalizeRoster(raw)
  const json = JSON.stringify(next)
  if (json === lastSentJson || json === JSON.stringify(snapshot())) return

  const localId = roster.currentId
  const localFields = state
  if (dirty) {
    const local = currentChar()
    if (local) {
      let incoming = next.chars.find((character) => character.id === local.id)
      if (!incoming && next.chars.length < MAX_CHARS) {
        incoming = { id: local.id, fields: normalizeFields(localFields) }
        next.chars.push(incoming)
      } else if (incoming) {
        incoming.fields = normalizeFields(localFields)
      }
      if (next.chars.some((character) => character.id === localId)) next.currentId = localId
    }
  }

  roster = next
  state = currentChar().fields
  renderAll()
  renderCharSelect()
}

/* ------------------------------------------------------------------ */
/* Отрисовка                                                          */
/* ------------------------------------------------------------------ */

function makeTick(index, flag, label) {
  const wrap = document.createElement('label')
  wrap.className = 'tick'
  wrap.title = `${label} · предмет ${index + 1}`

  const input = document.createElement('input')
  input.type = 'checkbox'
  input.dataset.invFlag = flag
  input.dataset.index = String(index)
  input.setAttribute('aria-label', `${label}: предмет ${index + 1}`)

  const box = document.createElement('span')
  box.className = 'box'
  box.setAttribute('aria-hidden', 'true')

  wrap.append(input, box)
  return wrap
}

function buildInventoryRows() {
  const rows = $('invRows')
  if (!rows) return
  const fragment = document.createDocumentFragment()
  for (let index = 0; index < INVENTORY_SLOTS; index += 1) {
    const row = document.createElement('div')
    row.className = 'inv-row'
    row.dataset.index = String(index)

    const text = document.createElement('input')
    text.type = 'text'
    text.className = 'inv-text'
    text.maxLength = MAX_INVENTORY_TEXT
    text.autocomplete = 'off'
    text.placeholder = `Предмет ${index + 1}`
    text.dataset.invText = String(index)
    text.setAttribute('aria-label', `Предмет ${index + 1}`)

    row.append(text, makeTick(index, 'bulky', 'Громоздкое'), makeTick(index, 'blast', 'Взрыв'))
    fragment.append(row)
  }
  rows.replaceChildren(fragment)
}

function renderCharSelect() {
  const select = $('charSelect')
  if (!select) return
  select.replaceChildren(
    ...roster.chars.map((character, index) => {
      const option = document.createElement('option')
      option.value = character.id
      option.textContent = charLabel(character, index)
      return option
    })
  )
  select.value = roster.currentId
  sendTitle()
}

function updateRollButtons() {
  for (const button of document.querySelectorAll('[data-check]')) {
    const ability = ABILITIES.find((item) => item.id === button.dataset.check)
    if (!ability) continue
    const missing = state[ability.id] === ''
    button.disabled = missing
    button.title = missing
      ? 'Сначала укажите значение характеристики'
      : `Проверка ${ability.label}: d20 ≤ ${state[ability.id]}`
  }
}

function updateBulkyWarning() {
  const warning = $('bulkyWarning')
  if (!warning) return
  const count = state.inventory.filter((item) => item.bulky).length
  if (count > 2) {
    warning.textContent = `Отмечено громоздких предметов: ${count}. Больше двух носить нельзя — по правилам ОЗ снижается до 0.`
    warning.classList.add('show')
  } else {
    warning.textContent = ''
    warning.classList.remove('show')
  }
}

function renderAll() {
  for (const input of document.querySelectorAll('[data-field]')) {
    const value = state[input.dataset.field] ?? ''
    if (input.value !== value) input.value = value
  }
  for (const input of document.querySelectorAll('[data-scar]')) {
    const value = state.scars[Number(input.dataset.scar)] ?? ''
    if (input.value !== value) input.value = value
  }
  for (const input of document.querySelectorAll('[data-inv-text]')) {
    const item = state.inventory[Number(input.dataset.invText)]
    const value = item ? item.text : ''
    if (input.value !== value) input.value = value
  }
  for (const input of document.querySelectorAll('[data-inv-flag]')) {
    const item = state.inventory[Number(input.dataset.index)]
    input.checked = Boolean(item && item[input.dataset.invFlag] === true)
  }
  for (const row of document.querySelectorAll('.inv-row')) {
    const item = state.inventory[Number(row.dataset.index)]
    row.classList.toggle('is-bulky', Boolean(item && item.bulky))
  }
  updateRollButtons()
  updateBulkyWarning()
}

function showLastRoll(text, success) {
  const box = $('lastRoll')
  if (!box) return
  box.textContent = text
  box.className = `last-roll ${success ? 'success' : 'failure'}`
}

function hideLastRoll() {
  const box = $('lastRoll')
  if (box) box.className = 'last-roll hidden'
}

/* ------------------------------------------------------------------ */
/* Изменения полей                                                    */
/* ------------------------------------------------------------------ */

function onFieldInput(input) {
  const key = input.dataset.field
  if (!key) return
  if (NUMERIC_FIELDS.has(key)) {
    const value = normalizeTypedNumber(input.value)
    if (input.value !== value) input.value = value
    state[key] = value
    updateRollButtons()
  } else {
    const value = input.value.slice(0, key === 'features' ? MAX_FEATURES : MAX_TEXT)
    if (input.value !== value) input.value = value
    state[key] = value
    if (key === 'name') renderCharSelect()
  }
  scheduleSave()
}

function onScarInput(input) {
  const index = Number(input.dataset.scar)
  if (!Number.isInteger(index) || index < 0 || index >= SCAR_SLOTS) return
  state.scars[index] = input.value.slice(0, MAX_SCAR)
  scheduleSave()
}

function onInventoryTextInput(input) {
  const index = Number(input.dataset.invText)
  if (!Number.isInteger(index) || !state.inventory[index]) return
  state.inventory[index].text = input.value.slice(0, MAX_INVENTORY_TEXT)
  scheduleSave()
}

function onInventoryFlagChange(input) {
  const index = Number(input.dataset.index)
  const flag = input.dataset.invFlag
  if (!state.inventory[index] || (flag !== 'bulky' && flag !== 'blast')) return
  state.inventory[index][flag] = input.checked
  const row = input.closest('.inv-row')
  if (row) row.classList.toggle('is-bulky', state.inventory[index].bulky)
  updateBulkyWarning()
  scheduleSave()
}

/* ------------------------------------------------------------------ */
/* Броски проверок                                                    */
/* ------------------------------------------------------------------ */

function rollD20() {
  try {
    const buffer = new Uint32Array(1)
    const limit = 0x100000000 - (0x100000000 % 20)
    let value = limit
    while (value >= limit) {
      crypto.getRandomValues(buffer)
      value = buffer[0]
    }
    return (value % 20) + 1
  } catch {
    return Math.floor(Math.random() * 20) + 1
  }
}

function rollCheck(abilityId) {
  const ability = ABILITIES.find((item) => item.id === abilityId)
  if (!ability) return
  const rawValue = state[ability.id]
  if (rawValue === '') return
  const value = Number(rawValue)
  const roll = rollD20()
  const success = roll === 1 || (roll !== 20 && roll <= value)
  const comparison = roll <= value ? '≤' : '>'
  const name = String(state.name || '').trim().slice(0, 60)
  const who = name ? `Бастион · ${name}` : 'Бастион'
  const note = roll === 1 ? ' · 1 — всегда успех' : roll === 20 ? ' · 20 — всегда провал' : ''
  const text = `${who} · ${ability.label}: d20 = ${roll} ${comparison} ${value} — ${success ? 'успех' : 'провал'}${note}`
  showLastRoll(text, success)
  postChat(text)
}

/* ------------------------------------------------------------------ */
/* Персонажи                                                          */
/* ------------------------------------------------------------------ */

function showCharacter(id) {
  roster.currentId = roster.chars.some((character) => character.id === id)
    ? id
    : roster.chars[0].id
  state = currentChar().fields
  renderAll()
  renderCharSelect()
  hideLastRoll()
  scheduleSave()
}

function addCharacter() {
  if (roster.chars.length >= MAX_CHARS) {
    setStatus(`достигнут лимит: ${MAX_CHARS} листов`)
    return
  }
  const character = blankCharacter()
  roster.chars.push(character)
  roster.currentId = character.id
  state = character.fields
  renderAll()
  renderCharSelect()
  hideLastRoll()
  scheduleSave()
  setStatus('создан новый лист')
  window.setTimeout(() => {
    const input = document.querySelector('[data-field="name"]')
    if (input) input.focus()
  }, 60)
}

function deleteCharacter() {
  const character = currentChar()
  if (!character) return
  const label = charLabel(character, roster.chars.indexOf(character))
  const question =
    roster.chars.length === 1
      ? `Удалить лист «${label}»? Вместо него будет создан пустой.`
      : `Удалить лист «${label}»?`
  if (!window.confirm(question)) return

  roster.chars = roster.chars.filter((item) => item.id !== character.id)
  if (roster.chars.length === 0) roster.chars.push(blankCharacter())
  showCharacter(roster.chars[0].id)
  setStatus('лист удалён')
}

function resetCurrent() {
  if (!window.confirm('Сбросить поля текущего листа?')) return
  const character = currentChar()
  if (!character) return
  character.fields = blankFields()
  state = character.fields
  lastSentJson = null
  renderAll()
  renderCharSelect()
  hideLastRoll()
  dirty = true
  commitSave()
  setStatus('лист сброшен')
}

/* ------------------------------------------------------------------ */
/* События                                                            */
/* ------------------------------------------------------------------ */

function bindEvents() {
  const sheetWrap = $('sheetWrap')
  if (sheetWrap) {
    sheetWrap.addEventListener('input', (event) => {
      const target = event.target
      if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) return
      if (target.dataset.field) onFieldInput(target)
      else if (target.dataset.scar !== undefined) onScarInput(target)
      else if (target.dataset.invText !== undefined) onInventoryTextInput(target)
    })

    sheetWrap.addEventListener('change', (event) => {
      const target = event.target
      if (target instanceof HTMLInputElement && target.dataset.invFlag) {
        onInventoryFlagChange(target)
      }
    })

    sheetWrap.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return
      const button = event.target.closest('button[data-check]')
      if (button) rollCheck(button.dataset.check)
    })
  }

  $('charSelect').addEventListener('change', (event) => {
    showCharacter(event.target.value)
  })
  $('newChar').addEventListener('click', addCharacter)
  $('deleteChar').addEventListener('click', deleteCharacter)
  $('reset').addEventListener('click', resetCurrent)
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return
  const data = event.data
  if (!data || data.__vttExt !== EXT_ID || data.type !== 'metadata') return

  remoteConnected = true
  if (data.state !== null && data.state !== undefined) {
    applyRemote(data.state)
    setStatus(dirty ? 'есть изменения…' : 'общее · сохранено')
    return
  }
  if (hasMeaningfulContent()) {
    scheduleSave()
  } else {
    setStatus('общее · сохранено')
  }
})

function sayHello() {
  if (window.parent === window) return
  postToParent({ type: 'hello' })
}

window.addEventListener('pagehide', () => {
  if (dirty) commitSave()
})

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && dirty) commitSave()
})

/* ------------------------------------------------------------------ */
/* Запуск                                                             */
/* ------------------------------------------------------------------ */

buildInventoryRows()
bindEvents()
roster = loadLocalRoster()
state = currentChar().fields
renderAll()
renderCharSelect()
sayHello()
window.setTimeout(sayHello, 300)
window.setTimeout(sayHello, 1000)
window.setTimeout(sendTitle, 400)
