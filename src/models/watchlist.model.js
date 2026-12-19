import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/db.js';

export class Watchlist extends Model {}

Watchlist.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
      allowNull: false,
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    stock_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
  },
  {
    sequelize,
    modelName: 'Watchlist',
    tableName: 'watchlists',
    timestamps: true,
    underscored: true,
    indexes: [
      {
        unique: true,
        fields: ['user_id', 'stock_id'],
        name: 'watchlists_user_id_stock_id_unique',
      },
    ],
  }
);

export default Watchlist;
