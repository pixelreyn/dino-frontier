import { MaterialRegistry } from '@engine/materials/material_registry';
import type { ProjectConfig } from '@engine/project/project_config';
import type { ServiceProvider } from '@engine/services/service_provider';
import { InstancedGrassMaterialCodec } from './assets/scripts/materials/instanced_grass_material';
import { RanchTerrainMaterialCodec } from './assets/scripts/materials/ranch_terrain_material';
import { ShellGrassMaterialCodec } from './assets/scripts/materials/shell_grass_material';
import { StylizedFoliageMaterialCodec } from './assets/scripts/materials/stylized_foliage_material';
import { StylizedRockMaterialCodec } from './assets/scripts/materials/stylized_rock_material';
import { StylizedWaterMaterialCodec } from './assets/scripts/materials/stylized_water_material';

export function configureProject(services: ServiceProvider, _config: ProjectConfig): void {
    const materials = services.find(MaterialRegistry);
    if (materials !== null) {
        materials.register(new StylizedWaterMaterialCodec());
        materials.register(new InstancedGrassMaterialCodec());
        materials.register(new ShellGrassMaterialCodec());
        materials.register(new RanchTerrainMaterialCodec());
        materials.register(new StylizedFoliageMaterialCodec());
        materials.register(new StylizedRockMaterialCodec());
    }
}
