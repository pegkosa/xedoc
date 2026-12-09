/** Audio runs in the VS Code renderer, including Remote-WSL and SSH. */
export function installAudio(postMessage: (message: unknown) => void): void {
  let playing: HTMLAudioElement | undefined;
  window.addEventListener('message', event => {
    const message = event.data as { type?: string; source?: string; volume?: number; test?: boolean };
    if (message.type !== 'sound' || typeof message.source !== 'string') return;
    playing?.pause();
    const audio = new Audio(message.source); playing = audio;
    audio.volume = Math.max(0, Math.min(1, (message.volume ?? 50) / 100));
    void audio.play().catch(() => {if(playing===audio)postMessage({ type: 'soundError', test: message.test === true });});
  });
}
