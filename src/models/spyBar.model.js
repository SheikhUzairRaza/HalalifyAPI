import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/db.js';

export class SpyBar extends Model {}

SpyBar.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
      allowNull: false,
    },
    date: {
      type: DataTypes.DATEONLY,
      allowNull: false,
      unique: true,
    },
    adjusted_close: {
      type: DataTypes.DECIMAL(12, 4),
      allowNull: false,
    },
    volume: {
      type: DataTypes.BIGINT,
      allowNull: true,
      defaultValue: 0,
    },
    verified_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
  },
  {
    sequelize,
    modelName: 'SpyBar',
    tableName: 'spy_bars',
    timestamps: true,
    underscored: true,
  }
);

export default SpyBar;
