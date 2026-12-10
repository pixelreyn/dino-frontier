import { MaterialRegistry } from '@engine/materials/material_registry';
import type { ProjectConfig } from '@engine/project/project_config';
import type { ServiceProvider } from '@engine/services/service_provider';
import { InstancedGrassMaterialCodec } from './assets/scripts/materials/instanced_grass_material';
import { ShellGrassMaterialCodec } from './assets/scripts/materials/shell_grass_material';
import { StylizedWaterMaterialCodec } from './assets/scripts/materials/stylized_water_material';

export function configureProject(services: ServiceProvider, _config: ProjectConfig): void {
    const materials = services.find(MaterialRegistry);
    if (materials !== null) {
        materials.register(new StylizedWaterMaterialCodec());
        materials.register(new InstancedGrassMaterialCodec());
        materials.register(new ShellGrassMaterialCodec());
    }
}
