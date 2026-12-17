import type { BuiltinAudio } from '../types/scenario';

export const audioSource = {
  en: {
    source: 'Audio source',
    earlyMedia: 'Early media (optional)',
    chooseVoice: 'Choose a built-in voice',
    voices: {
      'hello-ko': 'Korean greeting',
      'count-ko': 'Korean counting (1–5)',
      'hello-en': 'English greeting',
    } satisfies Record<BuiltinAudio, string>,
    selectFile: 'Select File',
    change: 'Change',
    clear: 'Clear',
    selecting: 'Selecting…',
    fileHint: 'MP3 is converted automatically. WAV and raw PCM require 8 kHz, 16-bit mono PCM.',
    fileSelected: 'Audio file selected',
    fileError: 'Invalid audio file',
    required: 'PlayAudio: choose a built-in voice or an audio file.',
    invalidVoice: 'Use a supported built-in voice with PlayAudio or Ringing only.',
    conflict: 'Choose either a built-in voice or an audio file, not both.',
    invalidMode: 'Choose a valid playback mode for PlayAudio.',
    invalidDuration: 'Loop duration must be a whole number from 1 to 86,400,000 ms.',
  },
  ko: {
    source: '재생할 음성',
    earlyMedia: '얼리 미디어 (선택)',
    chooseVoice: '기본 음성 선택',
    voices: {
      'hello-ko': '한국어 인사말',
      'count-ko': '한국어 숫자 세기 (1~5)',
      'hello-en': '영어 인사말',
    } satisfies Record<BuiltinAudio, string>,
    selectFile: '파일 선택',
    change: '파일 변경',
    clear: '선택 해제',
    selecting: '선택 중…',
    fileHint: 'MP3는 자동 변환합니다. WAV와 원시 PCM은 8 kHz·16비트·모노 PCM이어야 합니다.',
    fileSelected: '음성 파일을 선택했습니다.',
    fileError: '잘못된 음성 파일입니다',
    required: 'PlayAudio에서 기본 음성이나 음성 파일을 선택하세요.',
    invalidVoice: '지원하는 기본 음성은 PlayAudio와 Ringing에서만 사용할 수 있습니다.',
    conflict: '기본 음성과 음성 파일 중 하나만 선택하세요.',
    invalidMode: 'PlayAudio에서 재생 방식을 선택하세요.',
    invalidDuration: '반복 시간은 1~86,400,000ms 사이의 정수로 입력하세요.',
  },
} as const;

export type AudioSourceCopy = (typeof audioSource)[keyof typeof audioSource];
