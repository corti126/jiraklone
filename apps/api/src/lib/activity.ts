import prisma from '@taskflow/db';
import { randomUUID } from 'crypto';

/**
 * Registro de actividad y notificaciones internas (tablas activity_log y notification).
 * activity_log.scope guarda el workspace_id para poder listar la actividad de un workspace.
 * Un fallo al registrar no debe romper la operación principal: se informa por consola.
 */
export interface ActivityEntry {
  workspaceId: string;
  actorId: string;
  entityType: 'issue' | 'project' | 'comment' | 'member';
  entityId: string;
  action: string;
  issueId?: string | null;
  changed?: Record<string, unknown>;
  old?: Record<string, unknown>;
}

export async function recordActivity(entry: ActivityEntry): Promise<void> {
  try {
    await prisma.activityLog.create({
      data: {
        id: randomUUID(),
        issue_id: entry.issueId ?? null,
        entity_type: entry.entityType,
        entity_id: entry.entityId,
        scope: entry.workspaceId,
        action: entry.action,
        changed_fields: (entry.changed ?? {}) as object,
        old_values: (entry.old ?? {}) as object,
        actor_id: entry.actorId,
      },
    });
  } catch (error) {
    console.error('[activity] no se pudo registrar la actividad:', (error as Error).message);
  }
}

/**
 * Notifica a los usuarios indicados, excepto al actor y a quien ya no sea miembro
 * activo del workspace (un ex miembro no debe recibir títulos de issues).
 */
export async function notifyUsers(
  workspaceId: string,
  userIds: Array<string | null | undefined>,
  actorId: string,
  data: { type: string; content: string; issueId?: string | null; entityType?: string; entityId?: string },
): Promise<void> {
  const candidates = [...new Set(userIds.filter((u): u is string => !!u && u !== actorId))];
  if (candidates.length === 0) return;
  try {
    const active = await prisma.workspaceMember.findMany({
      where: { workspace_id: workspaceId, is_active: true, user_id: { in: candidates } },
      select: { user_id: true },
    });
    const targets = active.map((m) => m.user_id);
    if (targets.length === 0) return;
    await prisma.notification.createMany({
      data: targets.map((userId) => ({
        id: randomUUID(),
        user_id: userId,
        type: data.type,
        content: data.content.slice(0, 500),
        issue_id: data.issueId ?? null,
        entity_type: data.entityType ?? null,
        entity_id: data.entityId ?? null,
      })),
    });
  } catch (error) {
    console.error('[notification] no se pudo crear la notificación:', (error as Error).message);
  }
}
