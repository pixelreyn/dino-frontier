/**
 * Canonical Dino Frontier scene paths & expedition catalog.
 *
 * Architecture:
 * - `SCENE_MAIN_MENU` (`assets/scenes/main.node`): Overarching persistent GameFlowController + 3D Vista Main Menu.
 * - `SCENE_RANCH` (`assets/scenes/ranch.node`): Standalone-playable Ranch Valley Sanctuary Hub.
 * - `SCENE_EXPEDITION_MEADOW` (`assets/scenes/sunlit_meadow.node`): Standalone-playable Expedition Destination 1.
 */
export const SCENE_MAIN_MENU: string = 'assets/scenes/main.node';
export const SCENE_RANCH: string = 'assets/scenes/ranch.node';
export const SCENE_EXPEDITION_MEADOW: string = 'assets/scenes/sunlit_meadow.node';

export interface ExpeditionDescriptor {
    readonly id: string;
    readonly name: string;
    readonly subtitle: string;
    readonly scenePath: string;
}

export const EXPEDITION_CATALOG: readonly ExpeditionDescriptor[] = [
    {
        id: 'sunlit_meadow',
        name: 'Sunlit Meadow & Riverbend',
        subtitle: 'Cathedral Redwoods  •  Wildflower Ponds  •  Secret Grotto',
        scenePath: SCENE_EXPEDITION_MEADOW,
    },
];
