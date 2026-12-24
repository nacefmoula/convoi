import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { Optional } from '../../common/validation';
import { ExpenseCategoriesService } from './expense-categories.service';

export class CreateExpenseCategoryDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString() @IsNotEmpty() @MaxLength(40)
  label: string;

  /** Déjà comprise dans le prix de revient estimé : jamais ajoutée au résultat de gestion. */
  @Optional() @IsBoolean()
  includedInEstimate?: boolean;
}

export class UpdateExpenseCategoryDto {
  @Optional() @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsString() @IsNotEmpty() @MaxLength(40)
  label?: string;

  @Optional() @IsBoolean()
  active?: boolean;

  @Optional() @IsBoolean()
  includedInEstimate?: boolean;
}

/** Catégories de frais : gérées par le SUPER_ADMIN, lues par l'application du conducteur. */
@ApiTags('expenses')
@ApiBearerAuth()
@Roles(Role.SUPER_ADMIN)
@Controller()
export class ExpenseCategoriesController {
  constructor(private readonly categories: ExpenseCategoriesService) {}

  @Get('expense-categories')
  list() {
    return this.categories.listAll();
  }

  @Post('expense-categories')
  create(@Body() dto: CreateExpenseCategoryDto, @CurrentUser() actor: AuthUser) {
    return this.categories.create(dto, actor);
  }

  @Patch('expense-categories/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateExpenseCategoryDto, @CurrentUser() actor: AuthUser) {
    return this.categories.update(id, dto, actor);
  }

  @Delete('expense-categories/:id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    await this.categories.remove(id, actor);
  }

  /** Les catégories actives, pour le formulaire de note de frais. */
  @Get('me/expense-categories')
  @DriverOnly()
  active() {
    return this.categories.listActive();
  }
}
