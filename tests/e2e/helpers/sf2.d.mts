export interface Sf2ModulatorSpec {
  src: number
  dest: number
  amount: number
  amtSrc?: number
  transform?: number
}

export interface Sf2ZoneSpec {
  name?: string
  frequency: number
  seconds?: number
  sampleRate?: number
  rootKey?: number
  amplitude?: number
  loop?: boolean
  keyLow?: number
  keyHigh?: number
  velLow?: number
  velHigh?: number
  overrideRootKey?: number
  attenuationCb?: number
  pan?: number
  stereo?: boolean
  frequencyRight?: number
  amplitudeRight?: number
  filterFcCents?: number
  filterQCb?: number
  modLfoToPitchCents?: number
  vibLfoToPitchCents?: number
  modEnvToPitchCents?: number
  modLfoToFilterFcCents?: number
  modEnvToFilterFcCents?: number
  delayModLfoTc?: number
  freqModLfoCents?: number
  delayVibLfoTc?: number
  freqVibLfoCents?: number
  delayModEnvTc?: number
  attackModEnvTc?: number
  holdModEnvTc?: number
  decayModEnvTc?: number
  sustainModEnvPermille?: number
  releaseModEnvTc?: number
  modulators?: Sf2ModulatorSpec[]
}

export interface Sf2PresetSpec {
  name: string
  program: number
  bank?: number
  frequency?: number
  seconds?: number
  sampleRate?: number
  rootKey?: number
  amplitude?: number
  loop?: boolean
  stereo?: boolean
  frequencyRight?: number
  amplitudeRight?: number
  attenuationCb?: number
  pan?: number
  filterFcCents?: number
  filterQCb?: number
  modLfoToPitchCents?: number
  vibLfoToPitchCents?: number
  modEnvToPitchCents?: number
  modLfoToFilterFcCents?: number
  modEnvToFilterFcCents?: number
  delayModLfoTc?: number
  freqModLfoCents?: number
  delayVibLfoTc?: number
  freqVibLfoCents?: number
  delayModEnvTc?: number
  attackModEnvTc?: number
  holdModEnvTc?: number
  decayModEnvTc?: number
  sustainModEnvPermille?: number
  releaseModEnvTc?: number
  modulators?: Sf2ModulatorSpec[]
  zones?: Sf2ZoneSpec[]
}

export interface Sf2Spec {
  name: string
  presets: Sf2PresetSpec[]
}

export function buildSf2(spec: Sf2Spec): Uint8Array
export function writeGoldenSf2(filePath: string): string
export const GOLDEN_SF2: {
  fileName: string
  fontName: string
  programA: number
  nameA: string
  frequencyA: number
  programB: number
  nameB: string
  frequencyB: number
  programSplit: number
  nameSplit: string
  frequencySplitLow: number
  frequencySplitHigh: number
  programStereo: number
  nameStereo: string
  frequencyStereoLeft: number
  frequencyStereoRight: number
  programPanned: number
  namePanned: string
  attenuationCbPanned: number
  panPanned: number
  programModulated: number
  nameModulated: string
  modPanSrc: number
  modPanDest: number
  modPanAmount: number
  modAttenSrc: number
  modAttenDest: number
  modAttenAmount: number
  programFiltered: number
  nameFiltered: string
  filterFcCents: number
  filterQCb: number
  programModEnv: number
  nameModEnv: string
  modEnvFilterFcCents: number
  modEnvFilterDepthCents: number
  modEnvAttackTc: number
  modEnvSustainPermille: number
  rootKey: number
}
