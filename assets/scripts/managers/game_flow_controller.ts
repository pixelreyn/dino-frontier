import { BehaviourComponent } from '@engine/component/behaviour_component';
import { InputSystem } from '@engine/input/input_system';
import { serializable, skipSerialize } from '@engine/metadata/fields';
import type { SceneContext } from '@engine/scene/scene_context';
import { SceneManager } from '@engine/scene/scene_manager';
import { CoopSessionState } from '../net/coop_session_state';
import { GameSettingsStore } from '../settings/game_settings_store';
import { SCENE_EXPEDITION_MEADOW, SCENE_MAIN_MENU, SCENE_RANCH } from './scene_paths';

/**
 * Overarching persistent Game Flow Controller living in `assets/scenes/main.node`.
 *
 * - Keeps `main.node` resident (with `updating=false, rendering=false` -> 0 GPU/CPU overhead)
 *   while gameplay scenes (`ranch.node`, `sunlit_meadow.node`) run, cycling smoothly between
 *   Main Menu <-> Ranch Valley <-> Expedition Destinations.
 * - Both `ranch.node` and `sunlit_meadow.node` remain 100% standalone-playable when opened
 *   directly in the Editor: static helpers fall back cleanly to direct `SceneManager.transitionTo`
 *   whenever `GameFlowController.instance` is null.
 */
@serializable()
export class GameFlowController extends BehaviourComponent {
    @skipSerialize() public static instance: GameFlowController | null = null;
    /** Ephemeral transition spawn mode: '' | 'menu' | 'portal_foot' | 'portal_vehicle'. */
    @skipSerialize() public static pendingSpawnIntent: string = '';
    /** Ephemeral in-memory carried dinosaur species transferred ONLY on legitimate Outpost extraction (never saved to disk). */
    @skipSerialize() public static pendingReturnCargoSpecies: string = '';

    public static setTransitionContext(spawnIntent: string, carrySpecies: string = ''): void {
        GameFlowController.pendingSpawnIntent = spawnIntent;
        GameFlowController.pendingReturnCargoSpecies = carrySpecies;
    }

    public static consumeSpawnIntent(): string {
        const intent: string = GameFlowController.pendingSpawnIntent;
        GameFlowController.pendingSpawnIntent = '';
        return intent;
    }

    public static consumePendingReturnCargo(): string {
        const species: string = GameFlowController.pendingReturnCargoSpecies;
        GameFlowController.pendingReturnCargoSpecies = '';
        return species;
    }

    public static clearTransitionState(): void {
        GameFlowController.pendingSpawnIntent = '';
        GameFlowController.pendingReturnCargoSpecies = '';
    }

    @skipSerialize() public activeWorldScene: SceneContext | null = null;
    @skipSerialize() public activeWorldPath: string = '';
    @skipSerialize() public isTransitioning: boolean = false;
    @skipSerialize() public onReturnToMenuCallback: (() => void) | null = null;
    @skipSerialize() private menuScene: SceneContext | null = null;

    public override awake(): void {
        GameFlowController.instance = this;
        this.menuScene = this.node?.scene ?? null;
        if (this.menuScene !== null) {
            void GameSettingsStore.hydrateAll(this.menuScene.services);
        }
    }

    public override onDestroy(): void {
        if (GameFlowController.instance === this) {
            GameFlowController.instance = null;
        }
    }

    public get isInMainMenu(): boolean {
        return this.activeWorldScene === null;
    }

    /** Launch a gameplay world (`ranch.node` or an expedition) from the Main Menu or cycle from an active world. */
    public async launchWorld(targetPath: string, fadeDuration: number = 0.40): Promise<void> {
        if (this.isTransitioning) return;
        const menu = this.menuScene ?? this.node?.scene ?? null;
        if (menu === null) return;
        const sceneMgr = menu.services.find(SceneManager);
        if (sceneMgr === null) return;

        this.isTransitioning = true;
        const prevWorld = this.activeWorldScene;
        const fromScene = prevWorld ?? menu;
        const unloadPrev: boolean = prevWorld !== null;

        try {
            const loaded = await sceneMgr.transitionTo(targetPath, {
                from: fromScene,
                unloadFrom: unloadPrev,
                type: 'fade',
                duration: fadeDuration,
            });
            this.activeWorldScene = loaded;
            this.activeWorldPath = targetPath;
        } catch (err) {
            console.error('[GameFlowController] Failed transitioning to world:', targetPath, err);
            if (prevWorld === null) {
                menu.updating = true;
                menu.rendering = true;
            }
        } finally {
            this.isTransitioning = false;
        }
    }

    /** Return cleanly from the active gameplay world back to the resident Main Menu scene. */
    public async returnToMainMenu(fadeDuration: number = 0.35): Promise<void> {
        if (this.isTransitioning) return;
        const menu = this.menuScene ?? this.node?.scene ?? null;
        if (menu === null) return;
        const sceneMgr = menu.services.find(SceneManager);
        if (sceneMgr === null) return;

        const input = menu.services.find(InputSystem);
        if (input !== null && input.isPointerLockedState()) {
            input.unlockPointer();
        }

        const prevWorld = this.activeWorldScene;
        if (prevWorld === null) {
            menu.updating = true;
            menu.rendering = true;
            this.onReturnToMenuCallback?.();
            return;
        }

        this.isTransitioning = true;
        try {
            await sceneMgr.transitionTo(menu, {
                from: prevWorld,
                unloadFrom: true,
                type: 'fade',
                duration: fadeDuration,
            });
            this.activeWorldScene = null;
            this.activeWorldPath = '';
            this.onReturnToMenuCallback?.();
        } catch (err) {
            console.error('[GameFlowController] Failed returning to Main Menu:', err);
        } finally {
            this.isTransitioning = false;
        }
    }

    /**
     * Unified world-cycling entry point called by Ranch Road Gate, Expedition Outpost Pad, and Co-Op sync.
     * Uses the persistent `GameFlowController` when booted via `main.node`, or direct `SceneManager` when standalone!
     */
    public static requestWorldTransition(
        currentScene: SceneContext | null,
        targetPath: string,
        fadeDuration: number = 0.45,
    ): void {
        const flow = GameFlowController.instance;
        if (flow !== null && flow.node !== null && !flow.node.destroyed) {
            void flow.launchWorld(targetPath, fadeDuration);
            return;
        }
        if (currentScene === null) return;
        const sceneMgr = currentScene.services.find(SceneManager);
        if (sceneMgr === null) return;
        void sceneMgr.transitionTo(targetPath, {
            from: currentScene,
            unloadFrom: true,
            type: 'fade',
            duration: fadeDuration,
        });
    }

    /**
     * Unified Return-to-Main-Menu entry point called from the Pause Menu (`Esc`).
     * Restores the resident Main Menu when booted via `main.node`, or transitions to `assets/scenes/main.node` when standalone!
     */
    public static requestMainMenu(currentScene: SceneContext | null, fadeDuration: number = 0.35): void {
        if (currentScene !== null) {
            const input = currentScene.services.find(InputSystem);
            if (input !== null && input.isPointerLockedState()) {
                input.unlockPointer();
            }
        }
        // Leave active Co-Op session & discard any un-extracted expedition carry state cleanly
        GameFlowController.clearTransitionState();
        if (CoopSessionState.isMultiplayer()) {
            CoopSessionState.resetToSolo();
        }
        const flow = GameFlowController.instance;
        if (flow !== null && flow.node !== null && !flow.node.destroyed) {
            void flow.returnToMainMenu(fadeDuration);
            return;
        }
        if (currentScene === null) return;
        const sceneMgr = currentScene.services.find(SceneManager);
        if (sceneMgr === null) return;
        void sceneMgr.transitionTo(SCENE_MAIN_MENU, {
            from: currentScene,
            unloadFrom: true,
            type: 'fade',
            duration: fadeDuration,
        });
    }

    /** Helper returning the default destination opposite to the current world for quick cycling. */
    public static alternateWorldFor(currentPath: string): string {
        return currentPath === SCENE_RANCH ? SCENE_EXPEDITION_MEADOW : SCENE_RANCH;
    }
}
