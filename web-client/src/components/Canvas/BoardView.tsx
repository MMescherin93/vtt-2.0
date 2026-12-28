import { useEffect } from 'react'
import { BUILT_IN_EXTENSIONS, isExtensionVisible } from '@vtt/shared/plugins'
import {
  Board,
  CharacterSheetFrame,
  ChatPanel,
  DicePanel,
  FlDicePanel,
  ExtensionFrame,
  ExtensionsPanel,
  MapSwitcher,
  ModuleDock,
  NotesPanel,
  PdfPanel,
  PuzzleIcon,
  RootMovesPanel,
  RootRollPanel,
  useToolHotkeys,
  useUndoHotkeys
} from '@vtt/shared/ui'
import { useClientStore } from '../../store/useClientStore'
import { hostUrl } from '../../socket'
import { ClientToolbar } from '../Toolbar/ClientToolbar'
import { InitiativePanel } from '../InitiativePanel/InitiativePanel'

/** Стол игрока: канвас, упрощённый тулбар, чат и кубики */
export function BoardView() {
  const session = useClientStore((state) => state.session)
  const players = useClientStore((state) => state.players)
  const status = useClientStore((state) => state.status)
  const tool = useClientStore((state) => state.tool)
  const setTool = useClientStore((state) => state.setTool)
  const drawStyle = useClientStore((state) => state.drawStyle)
  const textSize = useClientStore((state) => state.textSize)
  const selectedTokenId = useClientStore((state) => state.selectedTokenId)
  const panels = useClientStore((state) => state.panels)
  const selfId = useClientStore((state) => state.selfId)
  const playerName = useClientStore((state) => state.playerName)
  const setSelectedToken = useClientStore((state) => state.setSelectedToken)
  const moveToken = useClientStore((state) => state.moveToken)
  const transformToken = useClientStore((state) => state.transformToken)
  const sendDrawing = useClientStore((state) => state.sendDrawing)
  const sendText = useClientStore((state) => state.sendText)
  const sendTextUpdate = useClientStore((state) => state.sendTextUpdate)
  const sendTextRemove = useClientStore((state) => state.sendTextRemove)
  const sendNoteAdd = useClientStore((state) => state.sendNoteAdd)
  const sendNoteUpdate = useClientStore((state) => state.sendNoteUpdate)
  const sendNoteRemove = useClientStore((state) => state.sendNoteRemove)
  const sendChat = useClientStore((state) => state.sendChat)
  const requestRoll = useClientStore((state) => state.requestRoll)
  const togglePanel = useClientStore((state) => state.togglePanel)
  const notice = useClientStore((state) => state.notice)
  const setNotice = useClientStore((state) => state.setNotice)
  const extensions = session?.enabledExtensions ?? {}
  const activeMapId = useClientStore((state) => state.activeMapId)
  const focusRequest = useClientStore((state) => state.focusRequest)
  const setActiveMap = useClientStore((state) => state.setActiveMap)
  const focusMap = useClientStore((state) => state.focusMap)
  const modulePanels = useClientStore((state) => state.modulePanels)
  const toggleModulePanel = useClientStore((state) => state.toggleModulePanel)
  const publishExtensionState = useClientStore((state) => state.publishExtensionState)
  const beacons = useClientStore((state) => state.beacons)
  const emoji = useClientStore((state) => state.emoji)
  const emojiSize = useClientStore((state) => state.emojiSize)
  const sendPointer = useClientStore((state) => state.sendPointer)
  const undoLast = useClientStore((state) => state.undoLast)

  const chatEnabled = extensions['chat'] ?? true
  const diceEnabled = extensions['dice'] ?? true
  const drawingEnabled = extensions['drawing'] ?? true
  const pointerEnabled = extensions['pointer'] ?? true
  const emojiEnabled = extensions['emoji'] ?? true
  const labelsEnabled =
    (extensions['token-labels'] ?? true) && (session?.settings.showTokenNames ?? true)
  const troikaEnabled = extensions['troika-initiative'] ?? false
  const troikaOpen = troikaEnabled && (modulePanels['troika-initiative'] ?? false)
  const sheetEnabled = extensions['troika-sheet'] ?? false
  const sheetOpen = sheetEnabled && (modulePanels['troika-sheet'] ?? false)
  const azagEnabled = extensions['azag-sheet'] ?? false
  const azagOpen = azagEnabled && (modulePanels['azag-sheet'] ?? false)
  const dice3dEnabled = extensions['dice3d'] ?? false
  const dice3dOpen = dice3dEnabled && (modulePanels['dice3d'] ?? false)
  const initiativeEnabled = extensions['initiative'] ?? false
  const initiativeOpen = initiativeEnabled && (modulePanels['initiative'] ?? false)
  const pdfEnabled = extensions['pdf-viewer'] ?? false
  const pdfOpen = pdfEnabled && (modulePanels['pdf-viewer'] ?? false)
  const notesEnabled = extensions['notes'] ?? false
  const notesOpen = notesEnabled && (modulePanels['notes'] ?? false)
  const flSheetEnabled = extensions['forbidden-lands-sheet'] ?? false
  const flSheetOpen = flSheetEnabled && (modulePanels['forbidden-lands-sheet'] ?? false)
  const flDiceEnabled = extensions['fl-dice'] ?? false
  const flDiceOpen = flDiceEnabled && (modulePanels['fl-dice'] ?? false)
  const agonSheetEnabled = extensions['agon-sheet'] ?? false
  const agonSheetOpen = agonSheetEnabled && (modulePanels['agon-sheet'] ?? false)
  const rootSheetEnabled = extensions['root-sheet'] ?? false
  const rootSheetOpen = rootSheetEnabled && (modulePanels['root-sheet'] ?? false)
  const rootRollEnabled = extensions['root-roll'] ?? false
  const rootRollOpen = rootRollEnabled && (modulePanels['root-roll'] ?? false)
  const rootMovesEnabled = extensions['root-moves'] ?? false
  const rootMovesOpen = rootMovesEnabled && (modulePanels['root-moves'] ?? false)
  const bastionSheetEnabled = extensions['bastion-sheet'] ?? false
  const bastionSheetOpen = bastionSheetEnabled && (modulePanels['bastion-sheet'] ?? false)
  const herokidsEnabled = extensions['herokids'] ?? false
  const herokidsOpen = herokidsEnabled && (modulePanels['herokids'] ?? false)

  const dockModules = BUILT_IN_EXTENSIONS.filter(
    (definition) =>
      definition.panel &&
      definition.icon &&
      isExtensionVisible(definition, 'player') &&
      (extensions[definition.id] ?? definition.defaultEnabled)
  )

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 4000)
    return () => window.clearTimeout(timer)
  }, [notice, setNotice])

  useUndoHotkeys(undoLast, (label) => setNotice(`Отменено: ${label}`))

  useToolHotkeys({
    onSelect: setTool,
    available: {
      select: true,
      pan: true,
      draw: drawingEnabled,
      erase: drawingEnabled,
      pointer: pointerEnabled,
      emoji: emojiEnabled,
      text: true,
      fog: false
    }
  })

  if (!session) return null

  return (
    <div className="relative h-full w-full overflow-hidden">
      <Board
        session={session}
        role="player"
        tool={tool}
        drawStyle={drawStyle}
        textSize={textSize}
        fogTool="brush"
        fogBrushSize={0}
        showFogPreview={false}
        assetsBaseUrl={hostUrl}
        cameraKey={`player-${session.id}`}
        selectedTokenId={selectedTokenId}
        onSelectToken={setSelectedToken}
        onMoveToken={moveToken}
        onTransformToken={transformToken}
        onAddDrawing={sendDrawing}
        onAddText={sendText}
        onUpdateText={sendTextUpdate}
        onRemoveText={sendTextRemove}
        onFogChange={() => {
          // Туман войны меняет только Мастер
        }}
        beacons={beacons}
        onPointerPing={sendPointer}
        emoji={emoji}
        emojiSize={emojiSize}
        showTokenLabels={labelsEnabled}
        focusMap={focusRequest}
        onActiveMapChange={setActiveMap}
      />

      <div className="pointer-events-none fixed left-3 top-3 z-40 flex items-center gap-2 rounded-xl border border-white/10 bg-[#14161f]/85 px-3 py-1.5 shadow-xl backdrop-blur-xl">
        <span
          className={`h-2 w-2 rounded-full ${
            status === 'connected' ? 'bg-green-500' : 'bg-amber-500'
          }`}
        />
        <div className="max-w-52">
          <div className="truncate text-sm font-semibold text-gray-100">{session.name}</div>
          <div className="text-[11px] text-gray-500">
            {players.length > 0 ? `${players.length} участников` : 'игрок'}
          </div>
        </div>
      </div>

      <ClientToolbar />

      {troikaOpen && (
        <ExtensionFrame
          title="Инициатива «Тройка»"
          src={`${hostUrl}/extensions/troika-initiative/index.html`}
          extensionId="troika-initiative"
          role="player"
          metaKey="com.troika.initiative/state"
          state={session.extensionState['troika-initiative'] ?? null}
          onClose={() => toggleModulePanel('troika-initiative', false)}
          width={760}
          height={620}
          storageKey="vtt.player.panel.troika"
          defaultPosition={{ x: 300, y: 60 }}
        />
      )}

      {sheetOpen && (
        <CharacterSheetFrame
          title="Лист персонажа «Тройка»"
          src={`${hostUrl}/extensions/troika-sheet/index.html`}
          extensionId="troika-sheet"
          role="player"
          allowPlayerWrite
          metaKey="com.troika.sheet/state"
          perClientSelection
          mergeListKey="chars"
          state={session.extensionState['troika-sheet'] ?? null}
          onChange={(next) => publishExtensionState('troika-sheet', next)}
          onClose={() => toggleModulePanel('troika-sheet', false)}
          width={920}
          height={720}
          storageKey="vtt.player.panel.sheet"
          defaultPosition={{ x: 240, y: 40 }}
        />
      )}

      {azagOpen && (
        <CharacterSheetFrame
          title="Лист персонажа AZAG"
          src={`${hostUrl}/extensions/azag-sheet/index.html`}
          extensionId="azag-sheet"
          role="player"
          allowPlayerWrite
          metaKey="com.azag.sheet/state"
          perClientSelection
          mergeListKey="chars"
          state={session.extensionState['azag-sheet'] ?? null}
          onChange={(next) => publishExtensionState('azag-sheet', next)}
          onClose={() => toggleModulePanel('azag-sheet', false)}
          width={Math.min(1440, window.innerWidth - 48)}
          height={Math.min(880, window.innerHeight - 150)}
          storageKey="vtt.player.panel.azag"
          defaultPosition={{ x: 60, y: 14 }}
        />
      )}

      {dice3dOpen && (
        <ExtensionFrame
          title="3D-кубики"
          src={`${hostUrl}/extensions/dice3d/index.html`}
          extensionId="dice3d"
          role="player"
          state={null}
          onChat={(text) => sendChat(text)}
          onClose={() => toggleModulePanel('dice3d', false)}
          width={920}
          height={Math.min(660, window.innerHeight - 200)}
          storageKey="vtt.player.panel.dice3d"
          defaultPosition={{ x: 320, y: 80 }}
        />
      )}

      {initiativeOpen && <InitiativePanel />}

      {notesOpen && (
        <NotesPanel
          sessionId={session.id}
          role="player"
          ownerKey={playerName || selfId || 'player'}
          notes={session.notes}
          onAdd={(note) => sendNoteAdd(note)}
          onUpdate={(patch) => sendNoteUpdate(patch)}
          onRemove={(noteId) => sendNoteRemove(noteId)}
          onClose={() => toggleModulePanel('notes', false)}
          storageKey="vtt.player.panel.notes"
        />
      )}

      {pdfOpen && (
        <PdfPanel
          sessionId={session.id}
          assetsBaseUrl={hostUrl}
          pdfs={session.pdfs}
          canManage={false}
          onPick={async () => null}
          onRemove={async () => false}
          onClose={() => toggleModulePanel('pdf-viewer', false)}
          storageKey="vtt.player.panel.pdf"
        />
      )}

      {flSheetOpen && (
        <CharacterSheetFrame
          title="Лист «Запретные земли»"
          src={`${hostUrl}/extensions/forbidden-lands-sheet/index.html`}
          extensionId="forbidden-lands-sheet"
          role="player"
          allowPlayerWrite
          metaKey="com.forbiddenlands.sheet/state"
          perClientSelection
          mergeListKey="chars"
          state={session.extensionState['forbidden-lands-sheet'] ?? null}
          onChange={(next) => publishExtensionState('forbidden-lands-sheet', next)}
          onClose={() => toggleModulePanel('forbidden-lands-sheet', false)}
          width={920}
          height={720}
          storageKey="vtt.player.panel.forbidden-lands"
          defaultPosition={{ x: 240, y: 40 }}
        />
      )}

      {flDiceOpen && (
        <FlDicePanel
          onSendChat={sendChat}
          onClose={() => toggleModulePanel('fl-dice', false)}
          storageKey="vtt.player.panel.fl-dice"
        />
      )}

      {agonSheetOpen && (
        <CharacterSheetFrame
          title="Агон — лист героя"
          src={`${hostUrl}/extensions/agon-sheet/index.html`}
          extensionId="agon-sheet"
          role="player"
          allowPlayerWrite
          metaKey="com.agon.sheet/state"
          perClientSelection
          mergeListKey="chars"
          state={session.extensionState['agon-sheet'] ?? null}
          onChange={(next) => publishExtensionState('agon-sheet', next)}
          onClose={() => toggleModulePanel('agon-sheet', false)}
          width={1000}
          height={760}
          storageKey="vtt.player.panel.agon-sheet"
          defaultPosition={{ x: 180, y: 20 }}
        />
      )}

      {rootSheetOpen && (
        <CharacterSheetFrame
          title="Корни — лист персонажа"
          src={`${hostUrl}/extensions/root-sheet/index.html`}
          extensionId="root-sheet"
          role="player"
          allowPlayerWrite
          metaKey="com.root.sheet/state"
          perClientSelection
          mergeListKey="chars"
          state={session.extensionState['root-sheet'] ?? null}
          onChange={(next) => publishExtensionState('root-sheet', next)}
          onChat={sendChat}
          onClose={() => toggleModulePanel('root-sheet', false)}
          width={1000}
          height={760}
          storageKey="vtt.player.panel.root-sheet"
          defaultPosition={{ x: 160, y: 18 }}
        />
      )}

      {rootRollOpen && (
        <RootRollPanel
          onSendChat={sendChat}
          onClose={() => toggleModulePanel('root-roll', false)}
          storageKey="vtt.player.panel.root-roll"
        />
      )}

      {rootMovesOpen && (
        <RootMovesPanel
          state={session.extensionState['root-moves'] ?? null}
          onChange={(next) => publishExtensionState('root-moves', next)}
          sheetState={session.extensionState['root-sheet'] ?? null}
          onSheetChange={(next) => publishExtensionState('root-sheet', next)}
          onSendChat={sendChat}
          onClose={() => toggleModulePanel('root-moves', false)}
          storageKey="vtt.player.panel.root-moves"
        />
      )}

      {bastionSheetOpen && (
        <CharacterSheetFrame
          title="Бастион — лист персонажа"
          src={`${hostUrl}/extensions/bastion-sheet/index.html`}
          extensionId="bastion-sheet"
          role="player"
          allowPlayerWrite
          metaKey="com.bastion.sheet/state"
          perClientSelection
          mergeListKey="chars"
          state={session.extensionState['bastion-sheet'] ?? null}
          onChange={(next) => publishExtensionState('bastion-sheet', next)}
          onChat={sendChat}
          onClose={() => toggleModulePanel('bastion-sheet', false)}
          width={1040}
          height={760}
          storageKey="vtt.player.panel.bastion-sheet"
          defaultPosition={{ x: 130, y: 16 }}
        />
      )}

      {herokidsOpen && (
        <CharacterSheetFrame
          title="Hero Kids — лист персонажа"
          src={`${hostUrl}/extensions/herokids/index.html`}
          extensionId="herokids"
          role="player"
          metaKey="com.herokids/state"
          state={session.extensionState['herokids'] ?? null}
          onChange={(next) => publishExtensionState('herokids', next)}
          onChat={sendChat}
          onClose={() => toggleModulePanel('herokids', false)}
          width={Math.min(1240, window.innerWidth - 48)}
          height={Math.min(960, window.innerHeight - 140)}
          storageKey="vtt.player.panel.herokids"
          defaultPosition={{ x: 40, y: 12 }}
        />
      )}

      <ModuleDock
        modules={dockModules}
        open={modulePanels}
        baseUrl={hostUrl}
        onToggle={(extensionId) => toggleModulePanel(extensionId)}
      />

      <MapSwitcher
        maps={session.maps}
        sessionId={session.id}
        assetsBaseUrl={hostUrl}
        activeMapId={activeMapId}
        onSelect={focusMap}
      />

      {chatEnabled && panels.chat && (
        <ChatPanel
          messages={session.chatLog}
          currentUserId={selfId}
          players={players}
          onSend={sendChat}
          onClose={() => togglePanel('chat')}
          storageKey="vtt.player.panel.chat"
          defaultPosition={{ x: 24, y: 320 }}
        />
      )}
      {diceEnabled && panels.dice && (
        <DicePanel
          history={session.rollLog}
          onRoll={requestRoll}
          onClose={() => togglePanel('dice')}
          storageKey="vtt.player.panel.dice"
          defaultPosition={{ x: 24, y: 24 }}
        />
      )}

      {panels.extensions && (
        <ExtensionsPanel
          definitions={BUILT_IN_EXTENSIONS}
          values={extensions}
          role="player"
          readOnly
          onClose={() => togglePanel('extensions')}
          storageKey="vtt.player.panel.extensions.v2"
          defaultPosition={{ x: 380, y: 380 }}
        />
      )}

      <button
        type="button"
        onClick={() => togglePanel('extensions')}
        title="Расширения"
        aria-label="Расширения"
        className={`fixed bottom-4 right-4 z-40 flex h-9 w-9 items-center justify-center rounded-lg border shadow-xl backdrop-blur-xl transition ${
          panels.extensions
            ? 'border-indigo-400/60 bg-indigo-500/30 text-indigo-100'
            : 'border-white/10 bg-[#14161f]/85 text-gray-300 hover:bg-white/10 hover:text-white'
        }`}
      >
        <PuzzleIcon size={18} />
      </button>

      {status !== 'connected' && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-amber-400/40 bg-amber-500/15 px-4 py-2 text-sm text-amber-100 shadow-xl backdrop-blur">
          {status === 'connecting' ? 'Подключение к столу…' : 'Связь потеряна — переподключение…'}
        </div>
      )}

      {notice && (
        <div className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-white/10 bg-[#14161f]/90 px-4 py-2 text-sm text-gray-200 shadow-xl backdrop-blur">
          {notice}
        </div>
      )}
    </div>
  )
}
