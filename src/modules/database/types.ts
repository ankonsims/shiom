import type { ColumnType } from "kysely";
export type Generated<T> = T extends ColumnType<infer S, infer I, infer U>
  ? ColumnType<S, I | undefined, U>
  : ColumnType<T, T | undefined, T>;
export type Timestamp = ColumnType<Date, Date | string, Date | string>;

export type Activity = {
    id: Generated<number>;
    start: number;
    end: number;
    title: Generated<string>;
    originalTitle: string | null;
    url: string | null;
    programId: number;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type Box = {
    id: Generated<number>;
    name: string;
    color: string;
    sort: Generated<number>;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type Dimension = {
    id: Generated<number>;
    name: string;
    color: string;
    sort: Generated<number>;
    code: string | null;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type DimensionLabel = {
    id: Generated<number>;
    dimensionId: number;
    labelId: number;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type DimensionProgram = {
    id: Generated<number>;
    dimensionId: number;
    programId: number;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type Domain = {
    id: Generated<number>;
    name: string;
    color: string;
    pattern: string;
    sort: Generated<number>;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type History = {
    id: Generated<number>;
    title: string;
    url: string;
    lastVisited: number;
    domainId: number;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type Label = {
    id: Generated<number>;
    name: string;
    color: string;
    sort: Generated<number>;
    planId: number;
    hidden: Generated<number>;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type Link = {
    id: Generated<number>;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type Moment = {
    id: Generated<number>;
    title: string;
    content: string;
    boxId: number;
    linkId: number | null;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type Note = {
    id: Generated<number>;
    start: number;
    end: number;
    planId: number;
    labelId: number;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type Overview = {
    id: Generated<number>;
    type: number;
    x: number;
    y: number;
    w: number;
    h: number;
    data: string;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type Plan = {
    id: Generated<number>;
    name: string;
    color: string;
    sort: Generated<number>;
    deletedAt: Generated<number>;
    hidden: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type Program = {
    id: Generated<number>;
    name: string;
    color: string;
    path: string;
    icon: string;
    platform: string;
    sort: Generated<number>;
    hidden: Generated<number>;
    useTitle: Generated<number>;
    showTitle: Generated<number>;
    filterRules: Generated<string>;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type Remark = {
    id: Generated<number>;
    title: string;
    desc: string;
    arg: string;
    time: number;
    programId: number;
    deletedAt: Generated<number>;
    createdAt: Generated<number>;
    updatedAt: Generated<number>;
};
export type DB = {
    activity: Activity;
    box: Box;
    dimension: Dimension;
    dimensionLabel: DimensionLabel;
    dimensionProgram: DimensionProgram;
    domain: Domain;
    history: History;
    label: Label;
    link: Link;
    moment: Moment;
    note: Note;
    overview: Overview;
    plan: Plan;
    program: Program;
    remark: Remark;
};
