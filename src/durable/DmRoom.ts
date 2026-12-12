// Durable Object for real-time DMs
// One instance per conversation (id = conversation ID)
// Provides WebSocket delivery for messages
import type { DurableObject as DO, DurableObjectState } from '@cloudflare/workers-types';

export interface DmRoomEnv {
  DB: D1Database;
  ENCRYPTION_KEY: string;
}

export interface DmRoomState {
  // Track WebSocket connections
  sessions: Set<WebSocket>;
}

export class DmRoom implements DO {
  public state: DurableObjectState;
  public env: DmRoomEnv;
  public sessions: Set<WebSocket>;

  constructor(state: DurableObjectState, env: DmRoomEnv) {
    this.state = state;
    this.env = env;
    this.sessions = new Set();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const convId = url.pathname.slice(1); // Remove leading /
    
    if (!convId) {
      return new Response('Conversation ID required', { status: 400 });
    }

    // Upgrade to WebSocket
    const webSocketPair = new WebSocketPair();
    const [ws1, ws2] = [webSocketPair[0], webSocketPair[1]];

    ws2.accept();
    this.sessions.add(ws2);

    ws2.addEventListener('message', (event) => {
      try {
        const data = JSON.parse(event.data as string);
        
        if (data.type === 'message') {
          // This would trigger message delivery to the client
          // For now, just echo back
          ws2.send(JSON.stringify({ 
            type: 'message_received',
            messageId: data.messageId
          }));
        } else if (data.type === 'ping') {
          ws2.send(JSON.stringify({ type: 'pong' }));
        }
      } catch (e) {
        console.error('DM WebSocket message error:', e);
      }
    });

    ws2.addEventListener('close', () => {
      this.sessions.delete(ws2);
    });

    ws2.addEventListener('error', (err) => {
      console.error('DM WebSocket error:', err);
      this.sessions.delete(ws2);
    });

    return new Response(null, { status: 101, webSocket: ws1 });
  }

  // Get unread count for a conversation (for notifications)
  async getUnreadCount(conversationId: string, userId: string): Promise<number> {
    const result = await this.env.DB.prepare(`
      SELECT COALESCE(unread_count, 0) as unread_count 
      FROM conversation_participants 
      WHERE conversation_id = ? AND user_id = ?
    `)
      .bind(conversationId, userId)
      .first<{ unread_count: number }>();
    
    return result?.unread_count ?? 0;
  }

  // Alarm handler for cleanup - close all connections periodically
  async alarm(): Promise<void> {
    for (const ws of this.sessions) {
      if (ws.readyState !== WebSocket.CLOSED) {
        ws.close();
      }
    }
    this.sessions.clear();
  }
}