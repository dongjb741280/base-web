declare module 'jssip' {
  export class WebSocketInterface { constructor(url: string) }
  export class UA {
    constructor(configuration: Record<string, any>)
    on(event: string, callback: (...args: any[]) => void): void
    start(): void
    stop(): void
  }
}
