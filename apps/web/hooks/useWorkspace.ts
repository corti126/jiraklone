'use client';

import { useState, useEffect } from 'react';
import { useAuthContext } from './AuthContext';

interface Workspace {
  id: string;
  name: string;
  slug?: string;
}

export interface WorkspaceContextState {
  activeWorkspace: Workspace | null;
  availableWorkspaces: Workspace[];
  selectWorkspace: (workspace: Workspace) => void;
  createWorkspace: (name: string, userId: string) => Promise<Workspace>;
  loadUserWorkspaces: () => Promise<void>;
}

const WORKSPACE_STORAGE_KEY = 'taskflow_active_workspace';

export function useWorkspace(): WorkspaceContextState {
  const { user } = useAuthContext();
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null);
  const [availableWorkspaces, setAvailableWorkspaces] = useState<Workspace[]>([]);

  // Cargar workspace persistente de localStorage
  useEffect(() => {
    if (user) {
      loadUserWorkspaces();
    }
  }, [user]);

  useEffect(() => {
    const savedWorkspace = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (savedWorkspace && activeWorkspace?.id !== savedWorkspace) {
      const parsed = JSON.parse(savedWorkspace);
      if (parsed.id && parsed.name) {
        setActiveWorkspace(parsed);
      }
    }
  }, []);

  const selectWorkspace = (workspace: Workspace) => {
    setActiveWorkspace(workspace);
    localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace));
  };

  // Esta función debería llamarse al backend para obtener workspaces del usuario
  // Como proxy no existe aún, esto es placeholder hasta que se implemente
  const loadUserWorkspaces = async () => {
    try {
      // TODO: Implementar llamada real a /api/workspaces después de crear proxy
      // Por ahora, simulamos con un workspace por defecto si no hay activeWorkspace
      if (!activeWorkspace && user) {
        // Placeholder - se llamará al backend real cuando exista
        const dummyWorkspace = { id: 'default', name: 'Mi Espacio', slug: 'default' };
        setActiveWorkspace(dummyWorkspace);
        setAvailableWorkspaces([dummyWorkspace]);
      }
    } catch (error) {
      console.error('Error al cargar workspaces del usuario:', error);
    }
  };

  const createWorkspace = async (name: string, userId: string): Promise<Workspace> => {
    // TODO: Implementar llamada real a /api/workspaces después de crear proxy
    return new Promise((resolve) => {
      setTimeout(() => {
        resolve({
          id: Date.now().toString(),
          name,
          slug: name.toLowerCase().replace(/\s+/g, '-'),
        });
      }, 1000);
    });
  };

  return {
    activeWorkspace,
    availableWorkspaces,
    selectWorkspace,
    createWorkspace,
    loadUserWorkspaces,
  };
}