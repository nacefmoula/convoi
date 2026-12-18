import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UploadedFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { SingleFile, UploadedFileData, requireFile } from '../files/upload';
import { ApproveExpenseDto, CreateExpenseDto, ListExpensesDto, ReimburseDto, RejectExpenseDto } from './expenses.dto';
import { ExpensesService } from './expenses.service';

@ApiTags('expenses')
@ApiBearerAuth()
@Roles(Role.COMPTA)
@Controller()
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  /** Possible hors service. La photo du justificatif est obligatoire. */
  @Post('me/expenses')
  @DriverOnly()
  @SingleFile()
  create(@Body() dto: CreateExpenseDto, @UploadedFile() file: UploadedFileData | undefined, @CurrentUser() user: AuthUser) {
    return this.expenses.create(dto, requireFile(file), user);
  }

  @Get('me/expenses')
  @DriverOnly()
  mine(@CurrentUser() user: AuthUser) {
    return this.expenses.mine(user.driverId!);
  }

  @Get('expenses')
  list(@Query() query: ListExpensesDto) {
    return this.expenses.list(query);
  }

  @Get('expenses/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.get(id);
  }

  @Post('expenses/:id/approve')
  @HttpCode(200)
  approve(@Param('id', ParseUUIDPipe) id: string, @Body() { vatAmount }: ApproveExpenseDto, @CurrentUser() actor: AuthUser) {
    return this.expenses.approve(id, actor, vatAmount);
  }

  @Post('expenses/:id/reject')
  @HttpCode(200)
  reject(@Param('id', ParseUUIDPipe) id: string, @Body() { reason }: RejectExpenseDto, @CurrentUser() actor: AuthUser) {
    return this.expenses.reject(id, reason, actor);
  }

  @Post('expenses/reimburse')
  @HttpCode(200)
  reimburse(@Body() { ids }: ReimburseDto, @CurrentUser() actor: AuthUser) {
    return this.expenses.reimburse(ids, actor);
  }
}
