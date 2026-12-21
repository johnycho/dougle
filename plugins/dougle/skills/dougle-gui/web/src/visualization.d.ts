declare module '*view.mjs' {
  export function mount(host: HTMLElement, css: string): (data: unknown) => void;
  export function shareImage(data: unknown): HTMLCanvasElement;
  export function scene(input: unknown): unknown;
}
