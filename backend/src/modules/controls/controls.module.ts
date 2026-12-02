import { Module } from '@nestjs/common';
import { ControlsController } from './controls.controller';
import { ApprovalsController } from './approvals.controller';
import { ControlScopeController } from './control-scope.controller';
import { AnnualPlanController } from './annual-plan.controller';
import { ControlsService } from './controls.service';
import { ControlScopeService } from './control-scope.service';
import { ControlDashboardService } from './control-dashboard.service';
import { AnnualPlanService } from './annual-plan.service';
import { DirectorateScopeService } from '../../common/services/directorate-scope.service';
import { PlanningController, PlanningGuideController } from './planning/planning.controller';
import { PlanningService } from './planning/planning.service';
import { PlanningParamService } from './planning/planning-param.service';
import { PlanningMasterService } from './planning/planning-master.service';
import { PlanningImportService } from './planning/planning-import.service';

@Module({
    // Sıra önemli: literal rotalar (scope-years, dashboard, scope/bulk,
    // scope/copy, annual-plan/*) ControlsController'ın `:id` catch-all
    // rotalarından ÖNCE eşleşmelidir.
    // BTİK planlama (controls/planning/*, controls/planning-guide/*) da literal rotadır.
    controllers: [ControlScopeController, AnnualPlanController, PlanningController, PlanningGuideController, ControlsController, ApprovalsController],
    providers: [ControlsService, ControlScopeService, ControlDashboardService, AnnualPlanService, DirectorateScopeService,
        PlanningService, PlanningParamService, PlanningMasterService, PlanningImportService],
    exports: [ControlsService, ControlScopeService, ControlDashboardService, PlanningService, PlanningParamService],
})
export class ControlsModule { }
