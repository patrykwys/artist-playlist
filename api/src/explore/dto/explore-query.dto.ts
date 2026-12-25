import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

const MAX_NAME_LENGTH = 200;

export class ExploreQueryDto {
  /** The artist in the middle of the map, in any spelling Last.fm can autocorrect. */
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Which artist? Send ?artist=…' })
  @MaxLength(MAX_NAME_LENGTH)
  artist: string;
}
