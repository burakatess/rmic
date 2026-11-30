import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { UserOffboardingService } from './user-offboarding.service';

@Module({
    controllers: [AdminController],
    providers: [AdminService, UserOffboardingService],
    exports: [AdminService],
})
export class AdminModule { }
