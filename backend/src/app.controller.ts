import { Controller, Get } from '@nestjs/common';
import { Public } from './auth/public.decorator';

@Controller()
export class AppController {
  @Public()
  @Get()
  getRoot(): { name: string; service: string } {
    return { name: 'CSEP API', service: 'csep-backend' };
  }
}
