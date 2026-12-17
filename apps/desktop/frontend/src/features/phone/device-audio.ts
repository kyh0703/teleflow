import { Events } from '@wailsio/runtime';
import { PhoneMicrophone, PhonePCM } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';

const sampleRate = 8000;
const frameSamples = 160;

function release(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

async function openDevices(context: AudioContext, microphone: boolean, signal?: AbortSignal) {
  if (microphone && !navigator.mediaDevices?.getUserMedia)
    throw new Error('Microphone access is unavailable in this window');
  const cancelled = Promise.withResolvers<never>();
  const abort = () => cancelled.reject(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  let stream: MediaStream | undefined;
  let abandoned = false;
  try {
    const permission =
      microphone &&
      navigator.mediaDevices
        .getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        })
        .then((input) => {
          if (abandoned) release(input);
          else stream = input;
        });
    await Promise.race([Promise.all([context.resume(), permission]), cancelled.promise]);
    return stream;
  } catch (error) {
    abandoned = true;
    if (stream) release(stream);
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

function listen(context: AudioContext, instanceID: string, sipCallID: string) {
  let next = 0;
  return Events.On('scenario:phone-audio', (event) => {
    const data: unknown = event.data;
    if (
      !data ||
      typeof data !== 'object' ||
      !('instanceId' in data) ||
      data.instanceId !== instanceID ||
      !('sipCallId' in data) ||
      data.sipCallId !== sipCallID ||
      !('pcm' in data) ||
      typeof data.pcm !== 'string' ||
      !data.pcm ||
      data.pcm.length > 4096
    )
      return;
    const now = context.currentTime;
    if (context.state !== 'running' || next - now > 0.12) return;
    let pcm: string;
    try {
      pcm = atob(data.pcm);
    } catch {
      return;
    }
    if (!pcm.length || pcm.length % 2) return;
    const buffer = context.createBuffer(1, pcm.length / 2, sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      const word = pcm.charCodeAt(2 * i) | (pcm.charCodeAt(2 * i + 1) << 8);
      samples[i] = (word >= 32768 ? word - 65536 : word) / 32768;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    if (next <= now) next = now + 0.04;
    source.start(next);
    next += buffer.duration;
  });
}

function capture(
  context: AudioContext,
  stream: MediaStream,
  instanceID: string,
  sipCallID: string,
  onError: (error: unknown) => void,
) {
  const source = context.createMediaStreamSource(stream);
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 3400;
  const processor = context.createScriptProcessor(512, 1, 1);
  const frame = new Uint8Array(frameSamples * 2);
  let offset = 0;
  let phase = 0;
  let pending: string | undefined;
  let sending: Promise<void> | undefined;

  async function send() {
    try {
      while (pending) {
        const pcm = pending;
        pending = undefined;
        await PhonePCM(instanceID, sipCallID, pcm);
      }
    } finally {
      sending = undefined;
    }
  }

  processor.onaudioprocess = ({ inputBuffer, outputBuffer }) => {
    outputBuffer.getChannelData(0).fill(0);
    const samples = inputBuffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      phase += sampleRate;
      if (phase < context.sampleRate) continue;
      phase -= context.sampleRate;
      const value = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768)));
      frame[offset++] = value;
      frame[offset++] = value >> 8;
      if (offset === frame.length) {
        offset = 0;
        pending = btoa(String.fromCharCode(...frame));
        sending ??= send().catch(onError);
      }
    }
  };
  source.connect(filter).connect(processor).connect(context.destination);
  return () => {
    processor.onaudioprocess = null;
    source.disconnect();
    filter.disconnect();
    processor.disconnect();
    pending = undefined;
    return sending;
  };
}

export async function prepareDeviceAudio(signal: AbortSignal) {
  signal.throwIfAborted();
  const context = new AudioContext({ latencyHint: 'interactive' });
  let stream: MediaStream | undefined;
  const close = async () => {
    if (stream) release(stream);
    await context.close();
  };
  try {
    stream = await openDevices(context, true, signal);
    signal.throwIfAborted();
    if (!stream || !stream.getAudioTracks().some(track => track.readyState === 'live')) {
      throw new Error('No microphone');
    }
    for (const track of stream.getAudioTracks()) track.enabled = false;
    if ('setSinkId' in HTMLMediaElement.prototype && navigator.mediaDevices.enumerateDevices) {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!devices.some(device => device.kind === 'audiooutput')) throw new Error('No audio output');
    }
    signal.throwIfAborted();
    if (context.state !== 'running') throw new Error('Audio output unavailable');
    return { context, stream, close };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function startDeviceAudio(
  instanceID: string,
  sipCallID: string,
  microphone: boolean,
  speaker: boolean,
  signal?: AbortSignal,
  onStopped?: () => void,
  prepared?: Awaited<ReturnType<typeof prepareDeviceAudio>>,
): Promise<() => Promise<void>> {
  if (!microphone && !speaker) {
    await PhoneMicrophone(instanceID, sipCallID, false, false);
    return async () => {};
  }
  const context = prepared?.context ?? new AudioContext({ latencyHint: 'interactive' });
  let stream: MediaStream | undefined = prepared?.stream;
  let stopCapture: (() => Promise<void> | undefined) | undefined;
  let unlisten: (() => void) | undefined;
  let enabling: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;

  async function cleanup() {
    signal?.removeEventListener('abort', interrupt);
    unlisten?.();
    const drained = stopCapture?.();
    if (stream) {
      for (const track of stream.getTracks()) track.removeEventListener('ended', interrupt);
      release(stream);
    }
    const disable = async () => {
      await drained;
      if (enabling) {
        await enabling;
        await PhoneMicrophone(instanceID, sipCallID, false, false);
      }
    };
    await Promise.all([context.close(), disable()]);
  }
  function stop() {
    return (stopping ??= cleanup());
  }
  function interrupt() {
    if (stopping) return;
    void stop()
      .catch((error) => console.error('Phone audio shutdown failed', error))
      .then(() => {
        if (!signal?.aborted) onStopped?.();
      });
  }

  try {
    signal?.throwIfAborted();
    if (!prepared) stream = await openDevices(context, microphone, signal);
    signal?.throwIfAborted();
    signal?.addEventListener('abort', interrupt, { once: true });
    enabling = Promise.resolve(PhoneMicrophone(instanceID, sipCallID, microphone, speaker));
    await enabling;
    signal?.throwIfAborted();
    if (speaker) unlisten = listen(context, instanceID, sipCallID);
    if (stream) {
      for (const track of stream.getAudioTracks()) {
        if (track.readyState === 'ended') throw new Error('Microphone disconnected');
        track.enabled = true;
        track.addEventListener('ended', interrupt);
      }
      stopCapture = capture(context, stream, instanceID, sipCallID, (error) => {
        console.error('Phone microphone stopped', error);
        interrupt();
      });
    }
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}
