// 所有命令 id 常量。字符串统一用 "<category>:<verb>" 形式，便于排序与去重。

export const CMD = {
  // File
  FILE_NEW: 'file:new',
  FILE_OPEN: 'file:open',
  FILE_OPEN_RECENT: 'file:openRecent', // 动态子项
  FILE_OPEN_PATH: 'file:openPath', // 接收 path 参数
  FILE_CLEAR_RECENT: 'file:clearRecent',
  FILE_CLOSE: 'file:close',
  FILE_SAVE: 'file:save',
  FILE_SAVE_AS: 'file:saveAs',
  FILE_REVERT: 'file:revert',
  FILE_IMPORT_AUDIO: 'file:importAudio',
  FILE_IMPORT_MIDI: 'file:importMidi',
  FILE_IMPORT_MUSICXML: 'file:importMusicXml',
  FILE_EXPORT_SELECTION_WAV: 'file:exportSelectionWav',
  FILE_BOUNCE_WAV: 'file:bounceWav',
  FILE_BOUNCE_MP3: 'file:bounceMp3',
  FILE_EXPORT_MIDI_SMF: 'file:exportMidiSmf',
  FILE_EXPORT_MUSICXML: 'file:exportMusicXml',
  FILE_PROJECT_SETTINGS: 'file:projectSettings',
  FILE_EXIT: 'file:exit',

  // Edit
  EDIT_UNDO: 'edit:undo',
  EDIT_REDO: 'edit:redo',
  EDIT_CUT: 'edit:cut',
  EDIT_COPY: 'edit:copy',
  EDIT_PASTE: 'edit:paste',
  EDIT_DELETE: 'edit:delete',
  EDIT_DUPLICATE: 'edit:duplicate',
  EDIT_SELECT_ALL: 'edit:selectAll',
  EDIT_DESELECT: 'edit:deselect',
  EDIT_PREFERENCES: 'edit:preferences',

  // Multitrack
  MULTITRACK_ADD_AUDIO: 'multitrack:addAudio',
  MULTITRACK_ADD_MIDI: 'multitrack:addMidi',
  MULTITRACK_DELETE: 'multitrack:delete',
  MULTITRACK_RENAME: 'multitrack:rename',
  MULTITRACK_COLOR: 'multitrack:color',
  MULTITRACK_MUTE_ALL: 'multitrack:muteAll',
  MULTITRACK_UNMUTE_ALL: 'multitrack:unmuteAll',
  MULTITRACK_UNSOLO_ALL: 'multitrack:unsoloAll',
  MULTITRACK_ARM: 'multitrack:arm',
  MULTITRACK_METRONOME: 'multitrack:metronome',

  // Metronome
  METRONOME_EDIT_PATTERN: 'metronome:editPattern',
  METRONOME_SOUND_PREFIX: 'metronome:sound:',

  // Clip
  CLIP_RENAME: 'clip:rename',
  CLIP_COLOR: 'clip:color',
  CLIP_GAIN: 'clip:gain',
  CLIP_PROPERTIES: 'clip:properties',
  CLIP_SPLIT_AT_PLAYHEAD: 'clip:splitAtPlayhead',
  CLIP_SPLIT_AT_SELECTION: 'clip:splitAtSelection',
  CLIP_NUDGE_LEFT: 'clip:nudgeLeft',
  CLIP_NUDGE_RIGHT: 'clip:nudgeRight',
  CLIP_NUDGE_UP: 'clip:nudgeUp',
  CLIP_NUDGE_DOWN: 'clip:nudgeDown',
  CLIP_SPLIT_ALL_AT_PLAYHEAD: 'clip:splitAllAtPlayhead',
  CLIP_RENDER_MIDI_TO_AUDIO: 'clip:renderMidiToAudio',
  CLIP_CREATE_SAMPLER: 'clip:createSampler',
  CLIP_GROUP: 'clip:group',
  CLIP_UNGROUP: 'clip:ungroup',
  CLIP_LOCK: 'clip:lock',
  CLIP_UNLOCK: 'clip:unlock',
  CLIP_SNAP_TO_ZERO: 'clip:snapToZero',

  // Effects
  EFFECTS_ADD_GAIN: 'effects:addGain',
  EFFECTS_ADD_PAN: 'effects:addPan',
  EFFECTS_ADD_INVERT_PHASE: 'effects:addInvertPhase',
  EFFECTS_BYPASS_ALL: 'effects:bypassAll',
  EFFECTS_REMOVE_ALL: 'effects:removeAll',
  EFFECTS_TOGGLE_RACK: 'effects:toggleRack',
  EFFECTS_ANALYZE_MIX: 'effects:analyzeMix',

  // View
  VIEW_ZOOM_IN: 'view:zoomIn',
  VIEW_ZOOM_OUT: 'view:zoomOut',
  VIEW_ZOOM_FIT: 'view:zoomFit',
  VIEW_ZOOM_SELECTION: 'view:zoomSelection',
  VIEW_SNAP_GRID: 'view:snapGrid',
  VIEW_SNAP_CLIP_EDGES: 'view:snapClipEdges',
  VIEW_SNAP_PLAYHEAD: 'view:snapPlayhead',
  VIEW_SHOW_TIME_RULER: 'view:showTimeRuler',
  VIEW_SHOW_MINI_MAP: 'view:showMiniMap',
  VIEW_SHOW_HEADER_DETAILS: 'view:showHeaderDetails',
  VIEW_SHOW_MEDIA_BROWSER: 'view:showMediaBrowser',
  VIEW_SHOW_LEVEL_METERS: 'view:showLevelMeters',
  VIEW_TRACK_HEIGHT_S: 'view:trackHeightS',
  VIEW_TRACK_HEIGHT_M: 'view:trackHeightM',
  VIEW_TRACK_HEIGHT_L: 'view:trackHeightL',

  // Window (L6.6)
  WINDOW_NEW: 'window:new',
  WINDOW_CLOSE: 'window:close',
  WINDOW_FULLSCREEN: 'window:fullscreen',
  WINDOW_DEVTOOLS: 'window:devtools',

  // Help (L6.6)
  HELP_DOCUMENTATION: 'help:documentation',
  HELP_SHORTCUTS: 'help:shortcuts',
  HELP_ABOUT: 'help:about',
  HELP_OPEN_LOGS: 'help:openLogs',
  HELP_OPEN_USER_DATA: 'help:openUserData',

  // AI Assistant
  ASSISTANT_TOGGLE: 'assistant:toggle',
  ASSISTANT_SETTINGS: 'assistant:settings',
  ASSISTANT_CLEAR: 'assistant:clear',

  // Instruments (L7.1)
  INSTRUMENTS_PICK: 'instruments:pick',
  INSTRUMENTS_LOAD_SF2: 'instruments:loadSf2',
  MULTITRACK_SET_INSTRUMENT: 'multitrack:setInstrument',

  // Effects (L7.2)
  EFFECTS_ADD_EQ: 'effects:addEq',
  EFFECTS_ADD_COMPRESSOR: 'effects:addCompressor',

  // Loops (L7.3)
  LOOPS_IMPORT_AUDIO: 'loops:importAudio',
  LOOPS_IMPORT_MIDI: 'loops:importMidi',
  LOOPS_DROP_TO_ARRANGE: 'loops:dropToArrange',

  // View / Reverb Bus (L7.4)
  VIEW_SWITCH_ARRANGE: 'view:switchArrange',
  VIEW_SWITCH_DETAIL: 'view:switchDetail',
  VIEW_SWITCH_SCORE: 'view:switchScore',
  VIEW_SWITCH_PERFORMANCE: 'view:switchPerformance',
  REVERB_BUS_TOGGLE: 'reverbBus:toggle',

  // Transport (L8.1)
  TRANSPORT_SET_TEMPO: 'transport:setTempo',
  TRANSPORT_SET_TIME_SIG_4_4: 'transport:setTimeSig-4/4',
  TRANSPORT_SET_TIME_SIG_3_4: 'transport:setTimeSig-3/4',
  TRANSPORT_SET_TIME_SIG_6_8: 'transport:setTimeSig-6/8',
  TRANSPORT_SET_TIME_SIG_7_8: 'transport:setTimeSig-7/8',
  TRANSPORT_SET_KEY_C_MAJ: 'transport:setKey-C-major',
  TRANSPORT_SET_KEY_G_MAJ: 'transport:setKey-G-major',
  TRANSPORT_SET_KEY_D_MAJ: 'transport:setKey-D-major',
  TRANSPORT_SET_KEY_A_MAJ: 'transport:setKey-A-major',
  TRANSPORT_SET_KEY_E_MAJ: 'transport:setKey-E-major',
  TRANSPORT_SET_KEY_B_MAJ: 'transport:setKey-B-major',
  TRANSPORT_SET_KEY_FSHARP_MAJ: 'transport:setKey-F#-major',
  TRANSPORT_SET_KEY_A_MIN: 'transport:setKey-A-minor',
  TRANSPORT_SET_KEY_E_MIN: 'transport:setKey-E-minor',
  TRANSPORT_SET_KEY_B_MIN: 'transport:setKey-B-minor',
  TRANSPORT_SET_KEY_D_MIN: 'transport:setKey-D-minor',
  TRANSPORT_SET_KEY_G_MIN: 'transport:setKey-G-minor',
  TRANSPORT_TOGGLE_METRONOME: 'transport:toggleMetronome',
  TRANSPORT_TOGGLE_METRONOME_MUTE: 'transport:toggleMetronomeMute',
  TRANSPORT_PLAY_PAUSE: 'transport:playPause',
  TRANSPORT_STOP: 'transport:stop',
  TRANSPORT_GO_START: 'transport:goStart',
  TRANSPORT_GO_END: 'transport:goEnd',
  TRANSPORT_PREV_EDGE: 'transport:prevEdge',
  TRANSPORT_NEXT_EDGE: 'transport:nextEdge',

  // Piano Roll (L8.2 / L8.3)
  PIANOROLL_TOOL_SELECT: 'pianoRoll:toolSelect',
  PIANOROLL_TOOL_DRAW: 'pianoRoll:toolDraw',
  PIANOROLL_TOOL_ERASE: 'pianoRoll:toolErase',
  PIANOROLL_SELECT_ALL: 'pianoRoll:selectAll',
  PIANOROLL_DELETE: 'pianoRoll:delete',
  PIANOROLL_QUANTIZE_BAR: 'pianoRoll:quantizeBar',
  PIANOROLL_QUANTIZE_BEAT: 'pianoRoll:quantizeBeat',
  PIANOROLL_QUANTIZE_HALF: 'pianoRoll:quantizeHalf',
  PIANOROLL_QUANTIZE_SIXTEENTH: 'pianoRoll:quantizeSixteenth',
  PIANOROLL_SCALE_HIGHLIGHT: 'pianoRoll:scaleHighlight',
  PIANOROLL_COPY: 'pianoRoll:copy',
  PIANOROLL_PASTE: 'pianoRoll:paste',
} as const

export type CommandId = (typeof CMD)[keyof typeof CMD]