import { sequelize } from '../config/db.js';
import User from './user.model.js';
import UserToken from './userToken.model.js';
import Stock from './stock.model.js';
import MarketData from './marketData.model.js';
import Feature from './feature.model.js';
import ComplianceCheck from './complianceCheck.model.js';
import ComplianceSnapshot from './complianceSnapshot.model.js';
import ComplianceChange from './complianceChange.model.js';
import UserAlertSettings from './userAlertSettings.model.js';
import ComplianceAlert from './complianceAlert.model.js';
import SpyBar from './spyBar.model.js';
import Watchlist from './watchlist.model.js';

// Setup associations
User.hasMany(UserToken, { foreignKey: 'user_id', as: 'tokens' });
UserToken.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

// Stock <-> MarketData Association (1-to-Many)
Stock.hasMany(MarketData, {
  foreignKey: 'stock_id',
  as: 'marketData',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});
MarketData.belongsTo(Stock, {
  foreignKey: 'stock_id',
  as: 'stock',
});

// Stock <-> Feature Association (1-to-Many)
Stock.hasMany(Feature, {
  foreignKey: 'stock_id',
  as: 'features',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});
Feature.belongsTo(Stock, {
  foreignKey: 'stock_id',
  as: 'stock',
});

// Stock <-> ComplianceCheck Association (1-to-Many)
Stock.hasMany(ComplianceCheck, {
  foreignKey: 'stock_id',
  as: 'complianceChecks',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});
ComplianceCheck.belongsTo(Stock, {
  foreignKey: 'stock_id',
  as: 'stock',
});

// User <-> Watchlist <-> Stock Associations
User.hasMany(Watchlist, {
  foreignKey: 'user_id',
  as: 'watchlistItems',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});
Watchlist.belongsTo(User, {
  foreignKey: 'user_id',
  as: 'user',
});

Stock.hasMany(Watchlist, {
  foreignKey: 'stock_id',
  as: 'watchlistEntries',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});
Watchlist.belongsTo(Stock, {
  foreignKey: 'stock_id',
  as: 'stock',
});

// Compliance Snapshots, Changes, Alert Settings & Alerts Associations
Stock.hasMany(ComplianceSnapshot, {
  foreignKey: 'stock_id',
  as: 'complianceSnapshots',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});
ComplianceSnapshot.belongsTo(Stock, {
  foreignKey: 'stock_id',
  as: 'stock',
});

Stock.hasMany(ComplianceChange, {
  foreignKey: 'stock_id',
  as: 'complianceChanges',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});
ComplianceChange.belongsTo(Stock, {
  foreignKey: 'stock_id',
  as: 'stock',
});
ComplianceChange.belongsTo(ComplianceSnapshot, {
  foreignKey: 'previous_snapshot_id',
  as: 'previousSnapshot',
});
ComplianceChange.belongsTo(ComplianceSnapshot, {
  foreignKey: 'current_snapshot_id',
  as: 'currentSnapshot',
});

User.hasOne(UserAlertSettings, {
  foreignKey: 'user_id',
  as: 'alertSettings',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});
UserAlertSettings.belongsTo(User, {
  foreignKey: 'user_id',
  as: 'user',
});

User.hasMany(ComplianceAlert, {
  foreignKey: 'user_id',
  as: 'complianceAlerts',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});
ComplianceAlert.belongsTo(User, {
  foreignKey: 'user_id',
  as: 'user',
});

Stock.hasMany(ComplianceAlert, {
  foreignKey: 'stock_id',
  as: 'complianceAlerts',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});
ComplianceAlert.belongsTo(Stock, {
  foreignKey: 'stock_id',
  as: 'stock',
});

ComplianceChange.hasMany(ComplianceAlert, {
  foreignKey: 'change_id',
  as: 'alerts',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',
});
ComplianceAlert.belongsTo(ComplianceChange, {
  foreignKey: 'change_id',
  as: 'change',
});

const db = {
  sequelize,
  User,
  UserToken,
  Stock,
  MarketData,
  Feature,
  ComplianceCheck,
  ComplianceSnapshot,
  ComplianceChange,
  UserAlertSettings,
  ComplianceAlert,
  SpyBar,
  Watchlist,
};

export {
  sequelize,
  User,
  UserToken,
  Stock,
  MarketData,
  Feature,
  ComplianceCheck,
  ComplianceSnapshot,
  ComplianceChange,
  UserAlertSettings,
  ComplianceAlert,
  SpyBar,
  Watchlist,
};
export default db;
